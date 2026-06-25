"""HTTP client for Wikidata SPARQL endpoint with rate limiting and retry."""

import asyncio
from dataclasses import dataclass
from typing import TYPE_CHECKING

import httpx

if TYPE_CHECKING:
    from rich.console import Console

WIKIDATA_ENDPOINT = "https://query.wikidata.org/sparql"
USER_AGENT = "Shelf-CatalogBuilder/1.0 (https://github.com/shelf-app; contact@shelf.app)"


@dataclass
class ClientConfig:
    """Configuration for the Wikidata HTTP client."""

    rate_limit_ms: int = 1000
    max_retries: int = 5
    retry_backoff_base_ms: int = 1000
    retry_backoff_429_ms: int = 30000  # 30 seconds for rate limit errors
    timeout_s: int = 120


class WikidataClient:
    """Async HTTP client for Wikidata SPARQL queries."""

    def __init__(self, config: ClientConfig | None = None) -> None:
        self.config = config or ClientConfig()
        self._last_request_time: float = 0
        self._request_count: int = 0
        self._retry_count: int = 0
        self._console: "Console | None" = None

    def set_console(self, console: "Console") -> None:
        """Set console for logging (use progress.console inside progress bars)."""
        self._console = console

    def _log(self, message: str) -> None:
        """Log a message if console is set."""
        if self._console:
            self._console.print(message)

    async def _rate_limit(self) -> None:
        """Enforce rate limiting between requests."""
        now = asyncio.get_event_loop().time()
        elapsed_ms = (now - self._last_request_time) * 1000
        wait_ms = self.config.rate_limit_ms - elapsed_ms

        if wait_ms > 0:
            await asyncio.sleep(wait_ms / 1000)

        self._last_request_time = asyncio.get_event_loop().time()

    async def query(self, sparql: str, description: str = "") -> list[dict]:
        """
        Execute a SPARQL query against Wikidata.

        Returns list of result bindings (dicts with 'value' keys).
        Implements exponential backoff retry on failure.
        """
        await self._rate_limit()
        self._request_count += 1

        headers = {
            "Accept": "application/sparql-results+json",
            "User-Agent": USER_AGENT,
        }

        for attempt in range(1, self.config.max_retries + 1):
            try:
                async with httpx.AsyncClient(timeout=self.config.timeout_s) as client:
                    response = await client.get(
                        WIKIDATA_ENDPOINT,
                        params={"query": sparql},
                        headers=headers,
                    )
                    response.raise_for_status()
                    data = response.json()
                    results = data.get("results", {}).get("bindings", [])
                    self._log(f"  [green]✓[/green] {description}: [cyan]{len(results)}[/cyan] results")
                    return results

            except httpx.TimeoutException:
                self._retry_count += 1
                is_last_attempt = attempt == self.config.max_retries
                if is_last_attempt:
                    self._log(f"  [red]✗[/red] {description}: Failed after {attempt} attempts (timeout)")
                    raise RuntimeError(f"Query timed out after {attempt} attempts")

                backoff_s = self.config.retry_backoff_base_ms * (2 ** (attempt - 1)) / 1000
                self._log(f"  [yellow]⏱[/yellow] {description}: Timeout, retry {attempt}/{self.config.max_retries} in {backoff_s:.0f}s...")
                await asyncio.sleep(backoff_s)

            except httpx.HTTPStatusError as e:
                self._retry_count += 1
                is_last_attempt = attempt == self.config.max_retries
                status_code = e.response.status_code

                if is_last_attempt:
                    self._log(f"  [red]✗[/red] {description}: Failed after {attempt} attempts (HTTP {status_code})")
                    raise RuntimeError(f"Query failed after {attempt} attempts: HTTP {status_code}") from e

                # Use longer backoff for 429 rate limit errors
                if status_code == 429:
                    backoff_s = self.config.retry_backoff_429_ms * attempt / 1000
                    self._log(f"  [yellow]⚠[/yellow] {description}: Rate limited (429), waiting {backoff_s:.0f}s...")
                else:
                    backoff_s = self.config.retry_backoff_base_ms * (2 ** (attempt - 1)) / 1000
                    self._log(f"  [yellow]![/yellow] {description}: HTTP {status_code}, retry {attempt}/{self.config.max_retries} in {backoff_s:.0f}s...")

                await asyncio.sleep(backoff_s)

            except httpx.RequestError as e:
                self._retry_count += 1
                is_last_attempt = attempt == self.config.max_retries
                if is_last_attempt:
                    self._log(f"  [red]✗[/red] {description}: Failed after {attempt} attempts ({type(e).__name__})")
                    raise RuntimeError(f"Query failed after {attempt} attempts: {e}") from e

                backoff_s = self.config.retry_backoff_base_ms * (2 ** (attempt - 1)) / 1000
                self._log(f"  [yellow]![/yellow] {description}: {type(e).__name__}, retry {attempt}/{self.config.max_retries} in {backoff_s:.0f}s...")
                await asyncio.sleep(backoff_s)

        raise RuntimeError("Unexpected: retry loop exited without return or raise")

    def get_stats(self) -> dict:
        """Return client statistics."""
        return {
            "requests": self._request_count,
            "retries": self._retry_count,
        }

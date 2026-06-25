from pydantic import BaseModel, Field


class ExternalIds(BaseModel):
    imdb: str | None = None
    tmdb: int | None = None


class Movie(BaseModel):
    id: str = Field(alias="_id")
    name: str
    year: int
    genres: list[str] = []
    countries: list[str] = []
    decade: str
    popularity: float = 0.0
    external_ids: ExternalIds | None = Field(default=None, alias="externalIds")
    aliases: list[str] = []

    model_config = {"populate_by_name": True}


class SearchResponse(BaseModel):
    results: list[Movie]

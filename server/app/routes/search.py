from fastapi import APIRouter, Query

from app.db import get_db
from app.models import Movie, SearchResponse

router = APIRouter()


@router.get("/search", response_model=SearchResponse)
async def search_movies(q: str = Query(..., min_length=1, max_length=200)) -> SearchResponse:
    db = await get_db()
    movies_col = db["movies"]

    pipeline = [
        {"$match": {"$text": {"$search": q}}},
        {"$addFields": {
            "textScore": {"$meta": "textScore"},
            "combinedScore": {
                "$multiply": [
                    {"$meta": "textScore"},
                    {"$add": [1, {"$ifNull": ["$popularity", 0]}]},
                ]
            },
        }},
        {"$sort": {"combinedScore": -1}},
        {"$limit": 10},
    ]

    results = [Movie.model_validate(doc) async for doc in movies_col.aggregate(pipeline)]
    return SearchResponse(results=results)

import pytest
from sqlalchemy import create_engine, inspect, text

from db.session import _add_missing_columns
from tests.conftest import generate_test_init_data


def test_catalog_upgrade_preserves_existing_rows_and_can_run_twice():
    engine = create_engine("sqlite:///:memory:")
    try:
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE products (id INTEGER PRIMARY KEY, title VARCHAR(255) NOT NULL)"))
            connection.execute(text("INSERT INTO products (id, title) VALUES (1, 'Eski mahsulot')"))
            _add_missing_columns(connection)
            _add_missing_columns(connection)
            fields = {field["name"] for field in inspect(connection).get_columns("products")}
            row = connection.execute(text("SELECT title, is_draft, dimensions FROM products WHERE id = 1")).one()
            assert {"source_price", "is_draft", "dimensions", "capacity_ml", "pieces"} <= fields
            assert row == ("Eski mahsulot", False, None)
    finally:
        engine.dispose()


@pytest.mark.asyncio
async def test_draft_lifecycle_retains_dish_specifications_and_cover_order(client):
    admin_headers = {"X-Telegram-Init-Data": generate_test_init_data(user_id=999999999)}

    draft_response = await client.post(
        "/api/admin/products",
        headers=admin_headers,
        json={
            "title": "Oq chinni likopcha", "category": "idish", "price": 0, "is_draft": True,
            "dimensions": "Ø 24 sm", "pieces": 6, "weight_grams": 720,
        },
    )
    assert draft_response.status_code == 200, draft_response.text
    draft = draft_response.json()
    product_id = draft["id"]
    assert draft["is_draft"] is True

    public_list = await client.get("/api/products", headers=admin_headers)
    public_detail = await client.get(f"/api/products/{product_id}", headers=admin_headers)
    admin_list = await client.get("/api/admin/products", headers=admin_headers)
    assert product_id not in {product["id"] for product in public_list.json()}
    assert public_detail.status_code == 404
    assert product_id in {product["id"] for product in admin_list.json() if product["is_draft"]}

    cannot_feature = await client.put("/api/admin/products/featured", headers=admin_headers, json={"product_id": product_id})
    cannot_publish = await client.put(f"/api/admin/products/{product_id}", headers=admin_headers, json={"is_draft": False})
    cannot_post = await client.post(f"/api/admin/products/{product_id}/post-to-channel", headers=admin_headers)
    assert cannot_feature.status_code == 409
    assert cannot_publish.status_code == 422
    assert cannot_post.status_code == 409

    published = await client.put(
        f"/api/admin/products/{product_id}",
        headers=admin_headers,
        json={"is_draft": False, "price": 125_000, "photos": ["cover.jpg", "detail.jpg"]},
    )
    assert published.status_code == 200, published.text
    public_detail = await client.get(f"/api/products/{product_id}")
    assert public_detail.status_code == 200
    product = public_detail.json()
    assert product["photos"] == ["cover.jpg", "detail.jpg"]
    assert product["dimensions"] == "Ø 24 sm"
    assert product["pieces"] == 6
    assert product["weight_grams"] == 720


@pytest.mark.asyncio
async def test_hero_requires_explicit_admin_selection_and_hides_unavailable_items(client):
    admin_headers = {"X-Telegram-Init-Data": generate_test_init_data(user_id=999999999)}
    selection = {"product_id": 1}

    assert (await client.get("/api/products/hero")).json() is None
    assert (await client.get("/api/admin/products/featured")).status_code == 401
    assert (await client.put("/api/admin/products/featured", json=selection)).status_code == 401
    selected = await client.put("/api/admin/products/featured", headers=admin_headers, json=selection)
    assert selected.status_code == 200 and selected.json() == selection
    assert (await client.get("/api/products/hero")).json()["id"] == 1

    updated = await client.put("/api/admin/products/1", headers=admin_headers, json={"in_stock": False})
    assert updated.status_code == 200
    assert (await client.get("/api/products/hero")).json() is None

    cleared = await client.put("/api/admin/products/featured", headers=admin_headers, json={"product_id": None})
    assert cleared.status_code == 200 and cleared.json() == {"product_id": None}

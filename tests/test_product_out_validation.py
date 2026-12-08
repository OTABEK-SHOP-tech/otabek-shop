from unittest.mock import AsyncMock, MagicMock

import pytest

from api.services.formatters import parse_channel_post
from bot.handlers.admin import ProductWizard, process_wizard_title
from db.models import Admin, Product
from tests.conftest import generate_test_init_data


@pytest.mark.asyncio
async def test_products_and_admin_stats_tolerate_short_or_empty_titles(client, test_db_session):
    admin_id = 77788899
    async with test_db_session() as session:
        session.add(Admin(telegram_id=admin_id, name="Chief Admin", role="admin"))
        session.add(
            Product(
                id=101,
                title="L",
                description="",
                price=75000,
                category="jempir",
                photos=[],
                sizes=["L"],
                colors=[],
                views=999,
                in_stock=True,
            )
        )
        session.add(
            Product(
                id=102,
                title="",
                description="",
                price=65000,
                category="scarf",
                photos=[],
                sizes=["Standart"],
                colors=[],
                views=50,
                in_stock=True,
            )
        )
        session.add(Product(id=103, title="Asl narxi: 50.000 so'm", price=80000, category="jempir"))
        await session.commit()

    # GET /api/products should return 200 without raising ValidationError
    resp = await client.get("/api/products")
    assert resp.status_code == 200
    items = {item["id"]: item for item in resp.json()}
    assert 101 in items and items[101]["title"] == "L"
    assert 102 in items and items[102]["title"] == "Scarf 🌸"
    assert items[103]["title"] == "Jempir 🌸"

    # GET /api/admin/stats should return 200 even when title='L' has the highest views
    admin_init = generate_test_init_data(user_id=admin_id, first_name="Chief Admin")
    stats_resp = await client.get("/api/admin/stats", headers={"X-Telegram-Init-Data": admin_init})
    assert stats_resp.status_code == 200
    top_viewed = stats_resp.json()["top_viewed_products"]
    assert any(p["id"] == 101 and p["title"] == "L" for p in top_viewed)

    # POST /api/admin/products must still enforce min_length=2 on write
    bad_create = await client.post(
        "/api/admin/products",
        headers={"X-Telegram-Init-Data": admin_init},
        json={"title": "L", "price": 70000, "category": "jempir"},
    )
    assert bad_create.status_code == 422


def test_parse_channel_post_rejects_short_and_size_only_titles():
    res1 = parse_channel_post("#jempir\nL\n70.000 so'm", apply_margin=False)
    assert res1["title"] != "L"
    assert len(res1["title"].strip()) >= 2

    res2 = parse_channel_post("L\n70000", apply_margin=False)
    assert res2["title"] != "L"
    assert len(res2["title"].strip()) >= 2

    res3 = parse_channel_post("#jempir\nS-XL\n95.000 so'm", apply_margin=False)
    assert res3["title"].upper() != "S-XL"
    assert res3["title"] == "Jempir 🌸"


@pytest.mark.asyncio
async def test_wizard_title_rejects_single_character_input():
    message = MagicMock()
    message.text = "L"
    message.answer = AsyncMock()

    state = MagicMock()
    state.update_data = AsyncMock()
    state.set_state = AsyncMock()

    await process_wizard_title(message, state)

    state.update_data.assert_not_called()
    state.set_state.assert_not_called()
    message.answer.assert_awaited_once()
    assert "kamida 2 ta" in message.answer.call_args.args[0]

    # Valid title still advances normally
    message.answer.reset_mock()
    message.text = "Koreyscha Jempir"
    await process_wizard_title(message, state)
    state.update_data.assert_awaited_once_with(title="Koreyscha Jempir")
    state.set_state.assert_awaited_once_with(ProductWizard.price)

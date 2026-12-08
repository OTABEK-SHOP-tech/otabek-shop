from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from aiogram.fsm.context import FSMContext
from aiogram.fsm.storage.base import StorageKey
from aiogram.fsm.storage.memory import MemoryStorage
from sqlalchemy import select

from api.services.formatters import build_channel_caption, parse_channel_post
from api.services.vision_ocr import parse_vision_response
from bot.handlers.admin import (
    ProductWizard,
    build_product_import_summary_keyboard,
    handle_edit_import_category,
    handle_open_draft,
    handle_save_product,
    process_product_import,
    process_wizard_category,
)
from db.models import Category, Product
from tests.conftest import generate_test_init_data


@pytest.mark.parametrize("category", [None, "kiyim", "koylak", "餐具", "tableware", "посуда"])
def test_vision_normalizes_dishware_and_preserves_explicit_clean_photo(category):
    data = parse_vision_response({
        "title": "Chinni piyolalar to'plami",
        "category": category,
        "raw_price": 30,
        "currency": "CNY",
        "sizes": ["36", "38"],
        "is_spec_screenshot": False,
    })
    assert data["category"] == "idish"
    assert data["sizes"] == ["Standart"]
    assert data["source_price"] == 54000
    assert data["is_spec_screenshot"] is False


def test_caption_distinguishes_dishware_from_clothing_with_a_gift():
    dish = parse_channel_post("#kiyim #idish\nChinni piyola\nNarx: 35 yuan")
    assert dish["category"] == "idish"
    assert dish["title"] == "Chinni piyola"
    assert parse_channel_post("#kiyim\nChinni piyola\n35 yuan")["category"] == "idish"
    assert parse_channel_post("#kiyim\nPaxtali futbolka\nSovg‘a: krujka")["category"] == "futbolka"
    assert parse_vision_response({"title": "Noma'lum mahsulot", "category": "kiyim"})["category"] == ""
    assert parse_vision_response({"title": "Sayohat uchun atir idishi", "category": "kosmetika"})["category"] == "kosmetika"
    caption = build_channel_caption("idish", 75000, title=dish["title"], sizes=["Standart"], adapted_style=True)
    assert "#idish" in caption
    assert "Razmer" not in caption
    assert "Standart" not in caption


@pytest.fixture
def admin_draft():
    state = FSMContext(storage=MemoryStorage(), key=StorageKey(bot_id=1, chat_id=5, user_id=5))
    message = MagicMock(answer=AsyncMock())
    message.answer.return_value = MagicMock(delete=AsyncMock())
    return message, state


@pytest.mark.asyncio
async def test_priced_unknown_photo_requires_category_before_preview(admin_draft, test_db_session):
    message, state = admin_draft
    response = {"success": True, "title": "Mahsulot", "category": "kiyim", "sizes": ["L"], "colors": ["Oq"]}
    with patch("bot.handlers.admin.extract_product_from_image", AsyncMock(return_value=response)), \
         patch("bot.handlers.admin.async_session_factory", test_db_session):
        await process_product_import(message, state, "70.000 so'm", [b"unknown_photo"])

    assert await state.get_state() == ProductWizard.category.state
    assert (await state.get_data())["category"] == ""
    keyboard = message.answer.call_args.kwargs["reply_markup"].inline_keyboard
    assert "cat_pick_idish" in {button.callback_data for row in keyboard for button in row}
    assert "wizard_save_fast" not in {button.callback_data for row in keyboard for button in row}


@pytest.mark.asyncio
async def test_album_uses_clean_photo_identity_and_saves_dishware(admin_draft, test_db_session):
    message, state = admin_draft
    screenshot = b"album_spec_screenshot"
    clean_file_id = "telegram-dish-photo"
    clean_photo = b"clean_photo_with_dishes"
    extracted = {
        screenshot: parse_vision_response({
            "title": "Paxtali futbolka", "category": "futbolka", "raw_price": 30,
            "sizes": ["M", "L"], "colors": ["Oq"], "is_spec_screenshot": True,
        }),
        clean_photo: parse_vision_response({
            "title": "Chinni piyola", "category": "idish", "is_spec_screenshot": False,
        }),
    }
    callback = MagicMock(answer=AsyncMock())
    callback.message = message
    message.edit_text = AsyncMock()
    with patch("bot.handlers.admin.load_import_photo", AsyncMock(side_effect=[screenshot, clean_photo])), \
         patch("bot.handlers.admin.extract_product_from_image", AsyncMock(side_effect=extracted.__getitem__)), \
         patch("bot.handlers.admin.async_session_factory", test_db_session), \
         patch("bot.handlers.admin.sync_product_to_cloud", AsyncMock()), \
         patch("bot.handlers.admin.post_product_to_channel", AsyncMock(return_value={"success": True})) as post:
        await process_product_import(message, state, "", [clean_file_id, screenshot])
        assert await state.get_state() == ProductWizard.confirm.state
        await handle_save_product(callback, state)

    async with test_db_session() as session:
        category = await session.get(Category, "idish")
        product = (await session.scalars(select(Product).where(Product.category == "idish"))).one()
        assert category.name == "Idish-tovoq"
        assert product.title == "Chinni piyola"
        assert product.sizes == ["Standart"]
        assert product.photos == [clean_file_id]
    post.assert_awaited_once()


@pytest.mark.asyncio
async def test_category_correction_keeps_draft_photos_and_price(admin_draft, test_db_session):
    message, state = admin_draft
    await state.set_state(ProductWizard.confirm)
    await state.set_data({
        "category": "kiyim", "title": "Kiyim 🌸", "price": 75000, "photos": ["dish_photo"],
        "sizes": ["L"], "colors": ["Oq"], "source_label": "Sehrli import",
    })
    callback = MagicMock(answer=AsyncMock(), message=message)
    message.edit_reply_markup = AsyncMock()
    with patch("bot.handlers.admin.async_session_factory", test_db_session):
        await handle_edit_import_category(callback, state)
        assert await state.get_state() == ProductWizard.category.state
        callback.data = "cat_pick_idish"
        await process_wizard_category(callback, state)

    data = await state.get_data()
    assert await state.get_state() == ProductWizard.confirm.state
    assert data["category"] == "idish" and data["sizes"] == ["Standart"]
    assert data["title"] == "Idish-tovoq 🌸"
    assert data["price"] == 75000 and data["photos"] == ["dish_photo"]


def test_preview_margin_is_collapsed_and_verified_dish_specs_appear_in_caption():
    initial = build_product_import_summary_keyboard(30, show_dish_specs=True)
    choices = {button.callback_data for row in initial.inline_keyboard for button in row}
    assert "wizard_margin_open" in choices and "wizard_margin_30" not in choices
    assert {"wizard_edit_title", "wizard_edit_category", "wizard_edit_specs", "wizard_save_draft"} <= choices
    expanded = build_product_import_summary_keyboard(30, show_margin_options=True)
    assert any(button.callback_data == "wizard_margin_30" for row in expanded.inline_keyboard for button in row)

    data = parse_vision_response({"category": "idish", "title": "Chinni piyola", "dimensions": "12 sm", "capacity_ml": 350, "pieces": "6"})
    assert (data["dimensions"], data["capacity_ml"], data["pieces"]) == ("12 sm", 350, 6)
    caption = build_channel_caption("idish", 75000, dimensions=data["dimensions"], capacity_ml=data["capacity_ml"], pieces=data["pieces"], adapted_style=True)
    assert "12 sm" in caption and "350 ml" in caption and "6 dona" in caption
    assert "Razmer" not in caption


@pytest.mark.asyncio
async def test_telegram_draft_is_private_and_can_be_opened_and_published(admin_draft, client, test_db_session):
    message, state = admin_draft
    message.edit_text = AsyncMock()
    callback = MagicMock(answer=AsyncMock(), message=message, data="wizard_save_draft")
    await state.set_state(ProductWizard.confirm)
    await state.set_data({
        "category": "idish", "title": "Yashil piyola", "price": 75000, "photos": ["green_cup"],
        "sizes": ["Standart"], "colors": ["Yashil"], "capacity_ml": 350, "pieces": 2,
    })
    with patch("bot.handlers.admin.async_session_factory", test_db_session), \
         patch("bot.handlers.admin.sync_product_to_cloud", AsyncMock()) as sync, \
         patch("bot.handlers.admin.post_product_to_channel", AsyncMock(return_value={"success": True})) as post:
        await handle_save_product(callback, state)
        post.assert_not_awaited()
        sync.assert_not_awaited()
        async with test_db_session() as session:
            draft = (await session.scalars(select(Product).where(Product.is_draft.is_(True)))).one()
        assert draft.capacity_ml == 350 and draft.pieces == 2
        assert await state.get_data() == {}
        assert (await client.get(f"/api/products/{draft.id}")).status_code == 404
        assert (await client.get("/api/products", params={"category": "idish"})).json() == []

        headers = {"X-Telegram-Init-Data": generate_test_init_data()}
        assert (await client.post("/api/cart", json={"product_id": draft.id}, headers=headers)).status_code == 404
        assert (await client.post("/api/wishlist/toggle", json={"product_id": draft.id}, headers=headers)).status_code == 404

        callback.data = f"admin_draft_open_{draft.id}"
        await handle_open_draft(callback, state)
        assert (await state.get_data())["saved_draft_id"] == draft.id
        callback.data = "wizard_save_fast"
        await handle_save_product(callback, state)
        post.assert_awaited_once()

    listings = (await client.get("/api/products", params={"category": "idish"})).json()
    assert len(listings) == 1 and listings[0]["id"] == draft.id and listings[0]["capacity_ml"] == 350


@pytest.mark.asyncio
async def test_stale_telegram_preview_cannot_publish_the_current_draft(admin_draft):
    message, state = admin_draft
    message.message_id = 100
    await state.set_state(ProductWizard.confirm)
    await state.set_data({"preview_message_id": 101, "saved_draft_id": 2})
    callback = MagicMock(answer=AsyncMock(), message=message, data="wizard_save_fast")
    with patch("bot.handlers.admin.save_product_draft", AsyncMock()) as save:
        await handle_save_product(callback, state)
    save.assert_not_called()
    callback.answer.assert_awaited_once()
    assert callback.answer.call_args.kwargs["show_alert"] is True
    assert (await state.get_data())["saved_draft_id"] == 2

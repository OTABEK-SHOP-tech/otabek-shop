import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ShieldCheck,
  Plus,
  Flame,
  Sparkles,
  Send,
  Upload,
  CheckCircle,
  XCircle,
  TrendingUp,
  Users,
  ShoppingBag,
  Clock,
  Eye,
  Heart,
  Edit2,
  Trash2,
  Share2,
  Gift,
  AlertTriangle,
  Search,
  Award,
  Ban,
  Check,
  Calendar,
  Folder,
  Star,
  ArrowLeft,
  ArrowRight,
  Image as ImageIcon,
} from 'lucide-react';
import { Product, Category, Order, Review, AdminStats, Contest, LeaderboardEntry, SuspiciousUserItem } from '../types';
import { formatPrice, getMediaUrl } from '../utils/format';
import { haptic } from '../utils/telegram';
import { Translations } from '../i18n';

const PLACE_BADGES = ['🥇', '🥈', '🥉'];
const placeBadge = (index: number): string => PLACE_BADGES[index] ?? '🏅';
const EDITOR_FIELD = 'min-h-11 w-full rounded-xl border border-sakura-pink/40 bg-sakura-cream px-3 py-2.5 text-base text-sakura-plum focus:border-sakura-darkrose focus:outline-none dark:bg-sakura-darkcardsoft dark:text-white sm:text-sm';

function contestPrizes(contest: Pick<Contest, 'prize_1' | 'prize_2' | 'prize_3' | 'prizes'>): string[] {
  return contest.prizes?.length ? contest.prizes : [contest.prize_1, contest.prize_2, contest.prize_3];
}

async function getAdminError(response: Response, fallback: string): Promise<string> {
  const body: { detail?: unknown; error?: unknown } = await response.json().catch(() => ({}));
  if (typeof body.detail === 'string') return body.detail;
  if (typeof body.error === 'string') return body.error;
  return fallback;
}

interface AdminPageProps {
  products: Product[];
  categories: Category[];
  initData: string;
  onRefreshProducts: () => void;
  onRefreshCategories?: () => void;
  onRefreshReviews?: () => void;
  t: Translations;
}

export const AdminPage: React.FC<AdminPageProps> = ({
  products,
  categories,
  initData,
  onRefreshProducts,
  onRefreshCategories,
  onRefreshReviews,
  t,
}) => {
  const [activeAdminSubTab, setActiveAdminSubTab] = useState<'products' | 'categories' | 'reviews' | 'orders' | 'contest' | 'stats' | 'broadcast'>('products');
  const [localCategories, setLocalCategories] = useState<Category[]>(categories);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatEmoji, setNewCatEmoji] = useState('🌸');
  const [newCatSlug, setNewCatSlug] = useState('');
  const [isSubmittingCat, setIsSubmittingCat] = useState(false);

  // Reviews Admin States
  const [reviewsList, setReviewsList] = useState<Review[]>([]);
  const [reviewsFilter, setReviewsFilter] = useState<'all' | 'pending' | 'approved'>('all');
  const [isLoadingReviews, setIsLoadingReviews] = useState(false);
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const productDialog = useRef<HTMLDialogElement>(null);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editorialProducts, setEditorialProducts] = useState<Product[] | null>(null);
  const [featuredId, setFeaturedId] = useState<number | null>(null);
  const [isSettingFeatured, setIsSettingFeatured] = useState(false);
  const [showDraftsOnly, setShowDraftsOnly] = useState(false);
  const [productQuery, setProductQuery] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [editorError, setEditorError] = useState('');

  // Contest Admin States
  const [activeContest, setActiveContest] = useState<Contest | null>(null);
  const [contestLeaderboard, setContestLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [suspiciousUsers, setSuspiciousUsers] = useState<SuspiciousUserItem[]>([]);
  const [historyContests, setHistoryContests] = useState<any[]>([]);
  const [isContestModalOpen, setIsContestModalOpen] = useState(false);
  const [isEditPrizesModalOpen, setIsEditPrizesModalOpen] = useState(false);
  const [userCheckQuery, setUserCheckQuery] = useState('');
  const [userCheckData, setUserCheckData] = useState<any | null>(null);

  // New Contest Form
  const [cPrize1, setCPrize1] = useState('');
  const [cPrize2, setCPrize2] = useState('');
  const [cPrize3, setCPrize3] = useState('');
  const [cDurationDays, setCDurationDays] = useState(7);
  const [cOnlyNewSubscribers, setCOnlyNewSubscribers] = useState(true);
  const [isCreatingContest, setIsCreatingContest] = useState(false);

  // Edit Prizes Form
  const [editP1, setEditP1] = useState('');
  const [editP2, setEditP2] = useState('');
  const [editP3, setEditP3] = useState('');

  // Form states for Add/Edit Product
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [oldPrice, setOldPrice] = useState('');
  const [category, setCategory] = useState('jempir');
  const [sizes, setSizes] = useState('');
  const [colors, setColors] = useState('');
  const [weightGrams, setWeightGrams] = useState('');
  const [dimensions, setDimensions] = useState('');
  const [capacityMl, setCapacityMl] = useState('');
  const [pieces, setPieces] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Broadcast state
  const [broadcastText, setBroadcastText] = useState('');
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [broadcastStatus, setBroadcastStatus] = useState<string | null>(null);

  // Keep local categories in sync with props
  useEffect(() => {
    setLocalCategories(categories);
  }, [categories]);

  const loadEditorialCatalog = useCallback(async (signal?: AbortSignal) => {
    if (!initData) return;
    setCatalogError('');
    try {
      const options = { headers: { 'X-Telegram-Init-Data': initData }, signal };
      const [catalog, featured] = await Promise.all([
        fetch('/api/admin/products?limit=1000', options),
        fetch('/api/admin/products/featured', options),
      ]);
      if (!catalog.ok || !featured.ok) throw new Error("Admin katalogi yuklanmadi");
      const [allProducts, selection]: [Product[], { product_id: number | null }] = await Promise.all([
        catalog.json(), featured.json(),
      ]);
      if (signal?.aborted) return;
      setEditorialProducts(allProducts);
      setFeaturedId(selection.product_id);
    } catch {
      if (!signal?.aborted) setCatalogError("Katalogni yuklab bo'lmadi. Qaytadan urinib ko'ring.");
    }
  }, [initData]);

  useEffect(() => {
    if (activeAdminSubTab !== 'products') return;
    const controller = new AbortController();
    void loadEditorialCatalog(controller.signal);
    return () => controller.abort();
  }, [activeAdminSubTab, loadEditorialCatalog]);

  useEffect(() => {
    const dialog = productDialog.current;
    if (!isProductModalOpen || !dialog) return;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>('#product-editor-title')?.focus({ preventScroll: true });
    return () => dialog.close();
  }, [isProductModalOpen]);

  const refreshCatalog = () => {
    void loadEditorialCatalog();
    onRefreshProducts();
    onRefreshCategories?.();
  };

  // Load reviews when tab changes
  useEffect(() => {
    if (activeAdminSubTab === 'reviews') {
      fetchAdminReviews();
    }
  }, [activeAdminSubTab, initData]);

  // Load stats, orders, contest data
  useEffect(() => {
    fetchStats();
    fetchOrders();
    fetchContestAdminData();
  }, [initData, activeAdminSubTab]);

  const fetchContestAdminData = async () => {
    try {
      const headers = { 'X-Telegram-Init-Data': initData };
      const resp = await fetch('/api/contest/active', { headers });
      if (resp.ok) {
        const data = await resp.json();
        setActiveContest(data.has_active_contest ? data.contest : null);
        if (data.has_active_contest && data.contest) {
          setEditP1(data.contest.prize_1);
          setEditP2(data.contest.prize_2);
          setEditP3(data.contest.prize_3);

          const bResp = await fetch('/api/contest/leaderboard?limit=20');
          if (bResp.ok) setContestLeaderboard(await bResp.json());

          const sResp = await fetch('/api/admin/contest/suspicious', { headers });
          if (sResp.ok) setSuspiciousUsers(await sResp.json());
        }
      }

      const hResp = await fetch('/api/admin/contest/history', { headers });
      if (hResp.ok) setHistoryContests(await hResp.json());
    } catch (e) {
      console.error('Error loading contest admin data:', e);
    }
  };

  const handleCreateContest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cPrize1.trim() || !cPrize2.trim() || !cPrize3.trim()) {
      alert("Iltimos, barcha 3 ta sovg'ani kiriting!");
      return;
    }
    setIsCreatingContest(true);
    haptic.impact('heavy');

    const endsAt = new Date();
    endsAt.setDate(endsAt.getDate() + cDurationDays);

    try {
      const resp = await fetch('/api/admin/contest/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({
          prize_1: cPrize1.trim(),
          prize_2: cPrize2.trim(),
          prize_3: cPrize3.trim(),
          ends_at: endsAt.toISOString(),
          only_new_subscribers: cOnlyNewSubscribers,
        }),
      });

      if (resp.ok) {
        setIsContestModalOpen(false);
        setCPrize1('');
        setCPrize2('');
        setCPrize3('');
        fetchContestAdminData();
        haptic.notification('success');
      } else {
        const err = await resp.json();
        alert(err.detail || 'Xatolik yuz berdi');
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsCreatingContest(false);
    }
  };

  const handleExtendContest = async (days: number) => {
    haptic.impact('medium');
    try {
      const resp = await fetch('/api/admin/contest/extend', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({ additional_days: days }),
      });
      if (resp.ok) {
        fetchContestAdminData();
        haptic.notification('success');
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleUpdatePrizes = async (e: React.FormEvent) => {
    e.preventDefault();
    haptic.impact('medium');
    try {
      const resp = await fetch('/api/admin/contest/prizes', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({
          prize_1: editP1.trim(),
          prize_2: editP2.trim(),
          prize_3: editP3.trim(),
        }),
      });
      if (resp.ok) {
        setIsEditPrizesModalOpen(false);
        fetchContestAdminData();
        haptic.notification('success');
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleEndContestNow = async () => {
    if (!window.confirm("Haqiqatan ham konkursni hozir yakunlamoqchimisiz? Natijalar hisoblanadi.")) return;
    haptic.impact('heavy');
    try {
      const resp = await fetch('/api/admin/contest/end-now', {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        fetchContestAdminData();
        haptic.notification('success');
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleCancelContest = async () => {
    if (!window.confirm("DIQQAT: Konkursni bekor qilsangiz, hech kim yutmaydi. Tasdiqlaysizmi?")) return;
    haptic.impact('heavy');
    try {
      const resp = await fetch('/api/admin/contest/cancel', {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        fetchContestAdminData();
        haptic.notification('warning');
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleApproveContestResults = async () => {
    haptic.impact('heavy');
    try {
      const resp = await fetch('/api/admin/contest/approve-results', {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        fetchContestAdminData();
        haptic.notification('success');
        alert("G'oliblar kanalga e'lon qilindi va xabarlar yuborildi! 🌸");
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleSearchUser = async () => {
    if (!userCheckQuery.trim()) return;
    try {
      const resp = await fetch(`/api/admin/contest/user-check/${encodeURIComponent(userCheckQuery.trim())}`, {
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        setUserCheckData(await resp.json());
      } else {
        alert("Foydalanuvchi topilmadi yoki bu ID bo'yicha ma'lumot yo'q.");
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleDisqualifyUser = async (userId: number) => {
    const reason = prompt("Diskvalifikatsiya sababi:", "Qoidabuzarlik");
    if (!reason) return;
    try {
      const resp = await fetch('/api/admin/contest/disqualify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({ user_id: userId, reason }),
      });
      if (resp.ok) {
        fetchContestAdminData();
        if (userCheckData) handleSearchUser();
        haptic.notification('success');
      }
    } catch (e) {
      console.error(e);
    }
  };

  const fetchStats = async () => {
    try {
      const resp = await fetch('/api/admin/stats', {
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        setStats(await resp.json());
      }
    } catch (e) {
      console.error(e);
    }
  };

  const fetchOrders = async () => {
    try {
      const resp = await fetch('/api/admin/orders', {
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        setOrders(await resp.json());
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setIsSubmittingCat(true);
    haptic.impact('medium');

    const cleanSlug = (newCatSlug.trim() || newCatName.trim().toLowerCase().replace(/[^a-z0-9]/g, '-')).replace(/^-+|-+$/g, '');
    try {
      const resp = await fetch('/api/admin/categories', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({
          name: newCatName.trim(),
          emoji: newCatEmoji.trim() || '🌸',
          slug: cleanSlug,
          sort_order: localCategories.length,
        }),
      });

      if (resp.ok) {
        setIsCategoryModalOpen(false);
        setNewCatName('');
        setNewCatEmoji('🌸');
        setNewCatSlug('');
        onRefreshCategories?.();
        haptic.notification('success');
      } else {
        const err = await resp.json();
        alert(err.detail || "Xatolik yuz berdi");
      }
    } catch (e) {
      console.error(e);
      alert("Bo'lim qo'shishda xatolik");
    } finally {
      setIsSubmittingCat(false);
    }
  };

  const handleDeleteCategory = async (slug: string, count: number) => {
    const confirmMsg = count > 0
      ? `Bu bo'limda ${count} ta mahsulot bor. Bo'lim va undagi barcha mahsulotlar o'chirilsinmi?`
      : `Haqiqatan ham '#${slug}' bo'limini o'chirib tashlamoqchimisiz?`;
    if (!window.confirm(confirmMsg)) return;

    haptic.impact('heavy');
    try {
      const resp = await fetch(`/api/admin/categories/${encodeURIComponent(slug)}?force=true`, {
        method: 'DELETE',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        onRefreshCategories?.();
        onRefreshProducts();
        haptic.notification('success');
      } else {
        const err = await resp.json();
        alert(err.detail || "O'chirishda xatolik yuz berdi");
      }
    } catch (e) {
      console.error(e);
    }
  };

  const fetchAdminReviews = async () => {
    setIsLoadingReviews(true);
    try {
      const resp = await fetch('/api/admin/reviews', {
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        setReviewsList(await resp.json());
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoadingReviews(false);
    }
  };

  const handleDeleteReview = async (reviewId: number) => {
    if (!window.confirm("Haqiqatan ham bu fikrni o'chirib tashlamoqchimisiz?")) return;
    haptic.impact('heavy');
    try {
      const resp = await fetch(`/api/admin/reviews/${reviewId}`, {
        method: 'DELETE',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        setReviewsList((prev) => prev.filter((r) => r.id !== reviewId));
        onRefreshReviews?.();
        haptic.notification('success');
      } else {
        alert("Fikrni o'chirishda xatolik");
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleToggleApproveReview = async (review: Review) => {
    haptic.impact('light');
    try {
      const resp = await fetch(`/api/admin/reviews/${review.id}/approve?approved=${!review.approved}`, {
        method: 'PATCH',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        const updated = await resp.json();
        setReviewsList((prev) => prev.map((r) => (r.id === review.id ? updated : r)));
        onRefreshReviews?.();
        haptic.notification('success');
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleToggleStock = async (product: Product) => {
    haptic.impact('light');
    try {
      const resp = await fetch(`/api/admin/products/${product.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({ in_stock: !product.in_stock }),
      });
      if (resp.ok) {
        refreshCatalog();
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleFeatureProduct = async (productId: number | null) => {
    if (isSettingFeatured) return;
    setIsSettingFeatured(true);
    setCatalogError('');
    try {
      const response = await fetch('/api/admin/products/featured', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': initData },
        body: JSON.stringify({ product_id: productId }),
      });
      if (!response.ok) throw new Error(await getAdminError(response, "Tanlovni saqlab bo'lmadi"));
      setFeaturedId(productId);
      onRefreshProducts();
      haptic.notification('success');
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : "Tanlovni saqlab bo'lmadi");
    } finally {
      setIsSettingFeatured(false);
    }
  };

  const handlePostToChannel = async (productId: number) => {
    haptic.impact('medium');
    try {
      const resp = await fetch(`/api/admin/products/${productId}/post-to-channel`, {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      const data = await resp.json();
      if (data.success) {
        alert("✅ Mahsulot kanalga muvaffaqiyatli joylandi! 🌸");
      } else {
        alert(data.detail || data.error || "Kanalga joylashda xatolik yuz berdi.");
      }
    } catch (e) {
      alert("Kanalga joylashda xatolik yuz berdi.");
    }
  };

  const handleDeleteProduct = async (productId: number) => {
    if (!confirm(t.confirmDelete)) return;
    haptic.notification('warning');
    try {
      const resp = await fetch(`/api/admin/products/${productId}`, {
        method: 'DELETE',
        headers: { 'X-Telegram-Init-Data': initData },
      });
      if (resp.ok) {
        refreshCatalog();
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || photos.length >= 15 || isUploadingPhoto) return;
    e.target.value = '';

    setIsUploadingPhoto(true);
    haptic.impact('light');

    const formData = new FormData();
    formData.append('file', file);

    try {
      const resp = await fetch('/api/admin/upload-photo', {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
        body: formData,
      });

      if (resp.ok) {
        const data = await resp.json();
        setPhotos((prev) => prev.length < 15 ? [...prev, data.file_id] : prev);
        haptic.notification('success');
      } else {
        alert("Rasm yuklashda xatolik yuz berdi.");
      }
    } catch (err) {
      console.error(err);
      alert("Rasm yuklab bo'lmadi.");
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const movePhoto = (index: number, destination: number) => {
    setPhotos((current) => {
      if (destination < 0 || destination >= current.length || destination === index) return current;
      const reordered = [...current];
      const [photo] = reordered.splice(index, 1);
      reordered.splice(destination, 0, photo);
      return reordered;
    });
  };

  const openAddModal = () => {
    setEditingProduct(null);
    setTitle('');
    setDescription('');
    setPrice('');
    setOldPrice('');
    setCategory(categories[0]?.slug || 'jempir');
    setSizes('');
    setColors('');
    setWeightGrams('');
    setDimensions('');
    setCapacityMl('');
    setPieces('');
    setPhotos([]);
    setEditorError('');
    setIsProductModalOpen(true);
  };

  const openEditModal = (p: Product) => {
    setEditingProduct(p);
    setTitle(p.title);
    setDescription(p.description || '');
    setPrice(p.price.toString());
    setOldPrice(p.old_price ? p.old_price.toString() : '');
    setCategory(p.category);
    setSizes(p.sizes?.join(', ') || '');
    setColors(p.colors?.join(', ') || '');
    setWeightGrams(p.weight_grams ? p.weight_grams.toString() : '');
    setDimensions(p.dimensions || '');
    setCapacityMl(p.capacity_ml?.toString() || '');
    setPieces(p.pieces?.toString() || '');
    setPhotos(p.photos || []);
    setEditorError('');
    setIsProductModalOpen(true);
  };

  const handleSaveProduct = async (asDraft: boolean) => {
    if (isSubmitting || isUploadingPhoto) return;
    setEditorError('');
    const productTitle = title.trim() || (asDraft ? 'Yangi mahsulot' : '');
    const productPrice = Number(price.replace(/[.\s]/g, ''));
    if (productTitle.length < 2) {
      setEditorError("Mahsulot nomini kiriting.");
      return;
    }
    if (!Number.isSafeInteger(productPrice) || productPrice < 0 || (!asDraft && productPrice === 0)) {
      setEditorError("Mahsulot narxini so'mda butun son bilan kiriting.");
      return;
    }
    if (!asDraft && (!editingProduct || editingProduct.is_draft) && !photos.length) {
      setEditorError("E'lon qilish uchun mahsulot rasmini qo'shing.");
      return;
    }

    setIsSubmitting(true);
    haptic.impact('medium');

    const payload = {
      title: productTitle,
      description: description.trim(),
      price: productPrice,
      old_price: oldPrice ? parseInt(oldPrice.replace(/\D/g, '') || '0') : null,
      category: category,
      photos: photos,
      sizes: category === 'idish' ? ['Standart'] : sizes.split(',').map((s) => s.trim()).filter(Boolean),
      colors: colors ? colors.split(',').map((c) => c.trim()).filter(Boolean) : [],
      weight_grams: weightGrams ? parseInt(weightGrams.replace(/\D/g, '') || '0') : null,
      dimensions: dimensions.trim() || null,
      capacity_ml: capacityMl ? Number(capacityMl) : null,
      pieces: pieces ? Number(pieces) : null,
      in_stock: editingProduct ? editingProduct.in_stock : true,
      is_draft: asDraft,
    };

    try {
      const url = editingProduct ? `/api/admin/products/${editingProduct.id}` : '/api/admin/products';
      const method = editingProduct ? 'PUT' : 'POST';

      const resp = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify(payload),
      });

      if (resp.ok) {
        setIsProductModalOpen(false);
        refreshCatalog();
        haptic.notification('success');
      } else {
        setEditorError(await getAdminError(resp, "Ma'lumotlarni tekshirib qayta saqlang."));
      }
    } catch {
      setEditorError("Saqlashda xatolik yuz berdi. Qaytadan urinib ko'ring.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateOrderStatus = async (orderId: number, newStatus: string) => {
    haptic.impact('medium');
    try {
      const resp = await fetch(`/api/admin/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({ status: newStatus }),
      });
      if (resp.ok) {
        fetchOrders();
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleSendBroadcast = async () => {
    if (!broadcastText.trim()) return;
    setIsBroadcasting(true);
    haptic.impact('heavy');

    try {
      const resp = await fetch('/api/admin/broadcast', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Init-Data': initData,
        },
        body: JSON.stringify({ text: broadcastText.trim() }),
      });
      if (resp.ok) {
        setBroadcastStatus("✅ Xabar tarqatish bot orqali boshlandi!");
        setBroadcastText('');
        setTimeout(() => setBroadcastStatus(null), 4000);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsBroadcasting(false);
    }
  };

  const adminProducts = editorialProducts ?? products;
  const featuredProduct = adminProducts.find((product) => product.id === featuredId);
  const query = productQuery.trim().toLocaleLowerCase();
  const visibleProducts = adminProducts.filter((product) => (
    (!showDraftsOnly || product.is_draft)
    && (!query || [product.title, product.category, `#${product.id}`].some((value) => value.toLocaleLowerCase().includes(query)))
  ));

  return (
    <div className="pb-32 px-4 max-w-md mx-auto">
      {/* Title */}
      <div className="py-3 flex items-center justify-between">
        <h2 className="text-lg font-black text-sakura-plum dark:text-white flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-sakura-rose" />
          <span>{t.adminDashboard}</span>
        </h2>
        <span className="text-[11px] font-bold text-white bg-sakura-rose px-2.5 py-0.5 rounded-full">
          Super Admin 🌸
        </span>
      </div>

      {/* Admin Subtabs */}
      <div className="flex bg-white/80 dark:bg-sakura-darkcard/80 p-1 rounded-2xl border border-sakura-pink/30 mb-4 shadow-xs overflow-x-auto gap-1">
        <button
          onClick={() => setActiveAdminSubTab('products')}
          className={`px-3 py-1.5 text-[11px] font-bold rounded-xl transition-all whitespace-nowrap ${
            activeAdminSubTab === 'products'
              ? 'bg-sakura-rose text-white shadow-sm'
              : 'text-sakura-plum/70 dark:text-sakura-blush/70'
          }`}
        >
          Mahsulotlar
        </button>
        <button
          onClick={() => setActiveAdminSubTab('categories')}
          className={`px-3 py-1.5 text-[11px] font-bold rounded-xl transition-all whitespace-nowrap ${
            activeAdminSubTab === 'categories'
              ? 'bg-sakura-rose text-white shadow-sm'
              : 'text-sakura-plum/70 dark:text-sakura-blush/70'
          }`}
        >
          🗂 Bo'limlar ({localCategories.length})
        </button>
        <button
          onClick={() => setActiveAdminSubTab('reviews')}
          className={`px-3 py-1.5 text-[11px] font-bold rounded-xl transition-all whitespace-nowrap ${
            activeAdminSubTab === 'reviews'
              ? 'bg-sakura-rose text-white shadow-sm'
              : 'text-sakura-plum/70 dark:text-sakura-blush/70'
          }`}
        >
          ⭐ Fikrlar ({reviewsList.length})
        </button>
        <button
          onClick={() => setActiveAdminSubTab('orders')}
          className={`px-3 py-1.5 text-[11px] font-bold rounded-xl transition-all whitespace-nowrap ${
            activeAdminSubTab === 'orders'
              ? 'bg-sakura-rose text-white shadow-sm'
              : 'text-sakura-plum/70 dark:text-sakura-blush/70'
          }`}
        >
          Buyurtmalar ({orders.filter((o) => ['new', 'awaiting_receipt', 'pending_approval'].includes(o.status)).length})
        </button>
        <button
          onClick={() => setActiveAdminSubTab('contest')}
          className={`px-3 py-1.5 text-[11px] font-bold rounded-xl transition-all whitespace-nowrap flex items-center gap-1 ${
            activeAdminSubTab === 'contest'
              ? 'bg-sakura-rose text-white shadow-sm'
              : 'text-sakura-plum/70 dark:text-sakura-blush/70'
          }`}
        >
          <Gift className="w-3.5 h-3.5" />
          <span>Konkurs</span>
        </button>
        <button
          onClick={() => setActiveAdminSubTab('stats')}
          className={`px-3 py-1.5 text-[11px] font-bold rounded-xl transition-all whitespace-nowrap ${
            activeAdminSubTab === 'stats'
              ? 'bg-sakura-rose text-white shadow-sm'
              : 'text-sakura-plum/70 dark:text-sakura-blush/70'
          }`}
        >
          Statistika
        </button>
        <button
          onClick={() => setActiveAdminSubTab('broadcast')}
          className={`px-3 py-1.5 text-[11px] font-bold rounded-xl transition-all whitespace-nowrap ${
            activeAdminSubTab === 'broadcast'
              ? 'bg-sakura-rose text-white shadow-sm'
              : 'text-sakura-plum/70 dark:text-sakura-blush/70'
          }`}
        >
          Tarqatish
        </button>
      </div>

      {/* ================= PRODUCTS TAB ================= */}
      {activeAdminSubTab === 'products' && (
        <div>
          <button
            onClick={openAddModal}
            className="w-full py-3 mb-4 rounded-2xl bg-gradient-to-r from-sakura-rose to-sakura-darkrose text-white font-black text-xs flex items-center justify-center gap-2 shadow-sakura active:scale-98 transition-transform"
          >
            <Plus className="w-4 h-4" />
            <span>{t.addNewProduct}</span>
          </button>

          <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-sakura-pink/30 bg-sakura-cream p-3 dark:bg-sakura-darkcardsoft">
            <div className="min-w-0">
              <p className="text-xs font-bold text-sakura-darkrose dark:text-sakura-pink">Kun mahsuloti</p>
              <p className="truncate text-sm font-semibold text-sakura-plum dark:text-white">
                {featuredProduct?.title ?? (featuredId ? `Mahsulot #${featuredId}` : 'Tanlanmagan')}
              </p>
              {featuredProduct && (!featuredProduct.in_stock || featuredProduct.is_draft) && (
                <p className="text-xs text-sakura-plum/80 dark:text-sakura-blush">Hozir bosh sahifada ko'rinmayapti</p>
              )}
            </div>
            {featuredId !== null && (
              <button
                type="button"
                onClick={() => void handleFeatureProduct(null)}
                disabled={isSettingFeatured}
                className="min-h-10 shrink-0 rounded-lg px-2 text-xs font-semibold text-sakura-darkrose disabled:opacity-60 dark:text-sakura-pink"
              >
                Tanlovni olib tashlash
              </button>
            )}
          </div>

          <div className="mb-3 flex items-center gap-2">
            <label className="flex min-h-11 flex-1 items-center gap-2 rounded-xl border border-sakura-pink/40 bg-white px-3 dark:bg-sakura-darkcard">
              <Search size={16} className="shrink-0 text-sakura-rose" />
              <input
                type="search"
                aria-label="Katalogda qidirish"
                placeholder="Nomi, toifasi yoki #ID"
                value={productQuery}
                onChange={(event) => setProductQuery(event.target.value)}
                className="min-w-0 flex-1 bg-transparent py-2 text-sm text-sakura-plum outline-none dark:text-white"
              />
            </label>
            <button
              type="button"
              aria-pressed={showDraftsOnly}
              onClick={() => setShowDraftsOnly((active) => !active)}
              className={`min-h-11 rounded-xl px-3 text-xs font-semibold ${showDraftsOnly ? 'bg-sakura-darkrose text-white' : 'border border-sakura-pink/40 text-sakura-plum dark:text-sakura-blush'}`}
            >
              Qoralamalar
            </button>
          </div>
          {catalogError && (
            <div role="alert" className="mb-3 flex items-center justify-between gap-2 rounded-lg bg-rose-50 p-2 text-sm text-rose-900 dark:bg-sakura-darkcardsoft dark:text-sakura-pink">
              <span>{catalogError}</span>
              <button type="button" onClick={() => void loadEditorialCatalog()} className="shrink-0 p-2 font-semibold">
                Qayta yuklash
              </button>
            </div>
          )}

          <div className="flex flex-col gap-2.5">
            {visibleProducts.map((p) => (
              <div
                key={p.id}
                className="rounded-2xl border border-sakura-pink/20 bg-white px-3 pt-3 dark:bg-sakura-darkcard"
              >
                <div className="flex items-center gap-3">
                  <div className="h-14 w-12 shrink-0 overflow-hidden rounded-lg bg-sakura-blush">
                    {p.photos?.[0] ? (
                      <img src={getMediaUrl(p.photos[0])} alt="" className="h-full w-full object-cover" loading="lazy" />
                    ) : (
                      <ImageIcon className="m-auto mt-4 text-sakura-darkrose" size={18} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-sakura-plum dark:text-white">{p.title}</p>
                    <p className="truncate text-xs text-sakura-plum/65 dark:text-sakura-blush">{categories.find((category) => category.slug === p.category)?.name ?? p.category}</p>
                    <p className="text-sm font-semibold tabular-nums text-sakura-darkrose dark:text-sakura-pink">
                      {p.price > 0 ? formatPrice(p.price) : 'Narx kiritilmagan'}
                    </p>
                  </div>
                  {p.is_draft ? (
                    <span className="rounded-lg bg-sakura-cream px-2 py-1 text-xs font-semibold text-sakura-darkrose dark:bg-sakura-darkcardsoft dark:text-sakura-pink">Qoralama</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleToggleStock(p)}
                      aria-label={p.in_stock ? `${p.title} — sotilgan deb belgilash` : `${p.title} — mavjud deb belgilash`}
                      className={`min-h-10 rounded-lg px-2 text-xs font-semibold ${p.in_stock ? 'text-emerald-800 dark:text-emerald-300' : 'text-sakura-plum/70 dark:text-sakura-blush'}`}
                    >
                      {p.in_stock ? 'Mavjud' : 'Sotilgan'}
                    </button>
                  )}
                </div>

                <div className="mt-2 flex items-center border-t border-sakura-pink/20">
                  <button type="button" onClick={() => openEditModal(p)} className="flex min-h-11 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-sakura-darkrose dark:text-sakura-pink">
                    <Edit2 size={15} /> {p.is_draft ? 'Qoralamani ochish' : 'Tahrirlash'}
                  </button>
                  {!p.is_draft && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleFeatureProduct(featuredId === p.id ? null : p.id)}
                        disabled={isSettingFeatured || (!p.in_stock && featuredId !== p.id)}
                        aria-pressed={featuredId === p.id}
                        aria-label="Kun mahsuloti"
                        title="Kun mahsuloti"
                        className="grid h-11 w-11 place-items-center rounded-lg text-sakura-darkrose disabled:opacity-40 dark:text-sakura-pink"
                      >
                        <Star size={18} fill={featuredId === p.id ? 'currentColor' : 'none'} />
                      </button>
                      <button type="button" onClick={() => void handlePostToChannel(p.id)} aria-label="Kanalga joylash" title="Kanalga joylash" className="grid h-11 w-11 place-items-center rounded-lg text-sakura-plum/75 dark:text-sakura-blush">
                        <Share2 size={17} />
                      </button>
                    </>
                  )}
                  <button type="button" onClick={() => void handleDeleteProduct(p.id)} aria-label="Mahsulotni o'chirish" title="Mahsulotni o'chirish" className="grid h-11 w-11 place-items-center rounded-lg text-sakura-plum/65 hover:text-rose-700 dark:text-sakura-blush">
                    <Trash2 size={17} />
                  </button>
                </div>
              </div>
            ))}
            {visibleProducts.length === 0 && <p className="py-6 text-center text-sm text-sakura-plum/75 dark:text-sakura-blush">Mahsulot topilmadi</p>}
          </div>
        </div>
      )}

      {/* ================= CATEGORIES TAB ================= */}
      {activeAdminSubTab === 'categories' && (
        <div>
          <button
            onClick={() => setIsCategoryModalOpen(true)}
            className="w-full py-3 mb-4 rounded-2xl bg-gradient-to-r from-sakura-rose to-sakura-darkrose text-white font-black text-xs flex items-center justify-center gap-2 shadow-sakura active:scale-98 transition-transform"
          >
            <Plus className="w-4 h-4" />
            <span>➕ Yangi bo'lim (kategoriya) qo'shish</span>
          </button>

          <div className="flex flex-col gap-2.5">
            {localCategories.map((c) => (
              <div
                key={c.slug}
                className="p-3.5 rounded-2xl bg-white/90 dark:bg-sakura-darkcard/90 backdrop-blur-md border border-sakura-pink/20 shadow-xs flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-sakura-blush/80 dark:bg-sakura-darkcardsoft flex items-center justify-center text-xl shrink-0 border border-sakura-pink/30">
                    {c.emoji || '🌸'}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-extrabold text-sm text-sakura-plum dark:text-white truncate">
                        {c.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-[11px] font-bold text-sakura-rose">#{c.slug}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-sakura-pink/20 text-sakura-darkrose dark:text-sakura-pink font-extrabold">
                        {c.product_count || 0} ta mahsulot
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => handleDeleteCategory(c.slug, c.product_count || 0)}
                  title="Bo'limni o'chirish"
                  className="p-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400 active:scale-90 transition-transform shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================= REVIEWS TAB ================= */}
      {activeAdminSubTab === 'reviews' && (
        <div>
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-extrabold text-sakura-plum dark:text-white">
              Jami fikrlar: {reviewsList.length} ta
            </span>
            <div className="flex gap-1 bg-white/70 dark:bg-sakura-darkcard p-0.5 rounded-xl border border-sakura-pink/20">
              <button
                onClick={() => setReviewsFilter('all')}
                className={`px-2.5 py-1 text-[10px] font-bold rounded-lg ${
                  reviewsFilter === 'all' ? 'bg-sakura-rose text-white' : 'text-sakura-plum/60'
                }`}
              >
                Barchasi
              </button>
              <button
                onClick={() => setReviewsFilter('pending')}
                className={`px-2.5 py-1 text-[10px] font-bold rounded-lg ${
                  reviewsFilter === 'pending' ? 'bg-sakura-rose text-white' : 'text-sakura-plum/60'
                }`}
              >
                Kutilmoqda
              </button>
              <button
                onClick={() => setReviewsFilter('approved')}
                className={`px-2.5 py-1 text-[10px] font-bold rounded-lg ${
                  reviewsFilter === 'approved' ? 'bg-sakura-rose text-white' : 'text-sakura-plum/60'
                }`}
              >
                Tasdiqlangan
              </button>
            </div>
          </div>

          {isLoadingReviews ? (
            <div className="py-8 text-center text-xs font-bold text-sakura-plum/50">
              Fikrlar yuklanmoqda... 🌸
            </div>
          ) : reviewsList.length === 0 ? (
            <div className="py-12 text-center rounded-2xl bg-white/60 dark:bg-sakura-darkcard/60 border border-dashed border-sakura-pink/30 p-4">
              <Star className="w-8 h-8 text-sakura-rose/40 mx-auto mb-2" />
              <p className="text-xs font-bold text-sakura-plum/60 dark:text-sakura-blush/60">
                Hozircha birorta ham mijoz fikri yo'q
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {reviewsList
                .filter((r) => {
                  if (reviewsFilter === 'pending') return !r.approved;
                  if (reviewsFilter === 'approved') return r.approved;
                  return true;
                })
                .map((r) => (
                  <div
                    key={r.id}
                    className="p-3.5 rounded-2xl bg-white/90 dark:bg-sakura-darkcard/90 backdrop-blur-md border border-sakura-pink/20 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-extrabold text-xs text-sakura-plum dark:text-white">
                            {r.customer_name || 'Mijoz'}
                          </span>
                          <span
                            className={`text-[9px] px-2 py-0.5 rounded-full font-extrabold ${
                              r.approved
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                                : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400'
                            }`}
                          >
                            {r.approved ? 'Tasdiqlangan ✅' : 'Kutilmoqda ⏳'}
                          </span>
                        </div>
                        <span className="text-[10px] text-sakura-plum/40 dark:text-sakura-blush/40 block mt-0.5">
                          {r.created_at ? new Date(r.created_at).toLocaleDateString() : ''}
                        </span>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => handleToggleApproveReview(r)}
                          title={r.approved ? "Yashirish" : "Tasdiqlash"}
                          className={`p-1.5 rounded-xl active:scale-90 transition-transform ${
                            r.approved
                              ? 'bg-amber-50 text-amber-600 hover:bg-amber-100'
                              : 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100'
                          }`}
                        >
                          {r.approved ? <Ban className="w-4 h-4" /> : <Check className="w-4 h-4" />}
                        </button>
                        <button
                          onClick={() => handleDeleteReview(r.id)}
                          title="Fikrni o'chirish"
                          className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 active:scale-90 transition-transform"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <p className="text-xs font-medium text-sakura-plum/80 dark:text-sakura-blush/80 leading-relaxed bg-sakura-bg/40 dark:bg-sakura-darkcardsoft p-2.5 rounded-xl">
                      "{r.text}"
                    </p>

                    {r.photos && r.photos.length > 0 && (
                      <div className="flex gap-2 mt-2.5 overflow-x-auto pb-1">
                        {r.photos.map((ph, idx) => (
                          <img
                            key={idx}
                            src={getMediaUrl(ph)}
                            alt=""
                            className="w-14 h-14 rounded-xl object-cover shrink-0 border border-sakura-pink/20"
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {/* ================= ORDERS TAB ================= */}
      {activeAdminSubTab === 'orders' && (
        <div className="flex flex-col gap-3">
          {orders.length === 0 ? (
            <p className="text-xs text-center py-8 text-sakura-plum/60">Hozircha buyurtmalar yo'q.</p>
          ) : (
            orders.map((o) => (
              <div
                key={o.id}
                className="p-4 rounded-3xl bg-white/90 dark:bg-sakura-darkcard/90 backdrop-blur-md border border-sakura-pink/20 shadow-sakura-sm"
              >
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <span className="font-extrabold text-sm block">Buyurtma #{o.id}</span>
                    <span className="text-[11px] text-sakura-plum/70 dark:text-sakura-blush/70">
                      Mijoz: {o.customer_name} ({o.customer_username ? `@${o.customer_username}` : 'No username'})
                    </span>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase ${
                        o.status === 'accepted'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
                          : o.status === 'cancelled'
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400'
                          : o.status === 'pending_approval'
                          ? 'bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400 animate-pulse'
                          : 'bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 animate-pulse'
                      }`}
                    >
                      {o.status === 'pending_approval'
                        ? 'Chek tekshirilmoqda ⏳'
                        : o.status === 'awaiting_receipt'
                        ? 'Chek kutilmoqda 📸'
                        : o.status === 'accepted'
                        ? 'Qabul qilindi ✅'
                        : o.status === 'cancelled'
                        ? 'Bekor qilindi ❌'
                        : o.status}
                    </span>
                    {o.receipt_photo_id && (
                      <span className="text-[9px] font-bold text-sakura-rose bg-sakura-blush/60 px-2 py-0.5 rounded-full">
                        📸 Chek yuklangan
                      </span>
                    )}
                  </div>
                </div>

                <div className="text-xs space-y-1 py-1.5 border-y border-sakura-pink/20 my-2">
                  {o.items_snapshot.map((it, idx) => (
                    <div key={idx} className="flex justify-between text-sakura-plum/80 dark:text-sakura-blush/80">
                      <span>
                        {idx + 1}. {it.title} ({it.qty} dona) {it.size ? `[${it.size}]` : ''}
                      </span>
                      <span className="font-bold">{formatPrice(it.price * it.qty)}</span>
                    </div>
                  ))}
                </div>

                <div className="flex justify-between items-center mt-2">
                  <div>
                    <span className="text-xs font-black text-sakura-rose">
                      Jami: {formatPrice(o.total)}
                    </span>
                    {o.estimated_cargo > 0 && (
                      <span className="text-[10px] text-sakura-plum/60 block">
                        + Kargo: {formatPrice(o.estimated_cargo)}
                      </span>
                    )}
                  </div>

                  {['new', 'pending_approval', 'awaiting_receipt'].includes(o.status) && (
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleUpdateOrderStatus(o.id, 'accepted')}
                        className="px-3 py-1 rounded-xl bg-emerald-500 text-white font-bold text-xs shadow-xs hover:bg-emerald-600 transition-colors"
                      >
                        Qabul ✅
                      </button>
                      <button
                        onClick={() => handleUpdateOrderStatus(o.id, 'cancelled')}
                        className="px-3 py-1 rounded-xl bg-rose-500 text-white font-bold text-xs shadow-xs hover:bg-rose-600 transition-colors"
                      >
                        Bekor ❌
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ================= CONTEST TAB ================= */}
      {activeAdminSubTab === 'contest' && (
        <div className="flex flex-col gap-3">
          {activeContest ? (
            <>
              {/* Active Contest Status Card */}
              <div className="p-4 rounded-3xl bg-white/90 dark:bg-sakura-darkcard/90 border border-sakura-pink/30 shadow-sakura-sm">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <Gift className="w-5 h-5 text-sakura-rose animate-bounce" />
                    <div>
                      <h4 className="text-sm font-black text-sakura-plum dark:text-white">
                        Konkurs #{activeContest.id}
                      </h4>
                      <span className="text-[10px] text-sakura-plum/60">
                        {activeContest.only_new_subscribers ? "🔒 Faqat yangi obunachilar" : "🔓 Barcha a'zolar"}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-full text-[11px] font-black ${
                      activeContest.status === 'active'
                        ? 'bg-emerald-100 text-emerald-700 animate-pulse'
                        : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    {activeContest.status === 'active' ? 'Faol 🟢' : 'Yakunlangan 🟡'}
                  </span>
                </div>

                {/* Prizes Display */}
                <div className="bg-sakura-blush/40 dark:bg-sakura-darkcardsoft/50 rounded-2xl p-3 my-2 space-y-1.5 text-xs">
                  {contestPrizes(activeContest).map((prize, index) => (
                    <div key={index} className="flex items-center justify-between">
                      <span className="font-bold flex items-center gap-1.5">
                        <span>{placeBadge(index)} {index + 1}-o'rin:</span>
                        <span className="text-sakura-rose font-black">{prize}</span>
                      </span>
                    </div>
                  ))}
                  <button
                    onClick={() => setIsEditPrizesModalOpen(true)}
                    className="w-full mt-2 py-1.5 rounded-xl border border-sakura-pink/40 text-[11px] font-bold text-sakura-rose bg-white dark:bg-sakura-darkcard"
                  >
                    ✏️ Sovg'alarni o'zgartirish
                  </button>
                </div>

                {/* Action buttons */}
                <div className="grid grid-cols-2 gap-2 mt-3 text-xs">
                  <button
                    onClick={() => handleExtendContest(1)}
                    className="py-2 px-2 rounded-xl bg-pink-100 text-pink-700 dark:bg-pink-950/60 dark:text-pink-300 font-bold text-[11px]"
                  >
                    ➕ 1 kun uzaytirish
                  </button>
                  <button
                    onClick={() => handleExtendContest(3)}
                    className="py-2 px-2 rounded-xl bg-pink-100 text-pink-700 dark:bg-pink-950/60 dark:text-pink-300 font-bold text-[11px]"
                  >
                    ➕ 3 kun uzaytirish
                  </button>
                  <button
                    onClick={handleEndContestNow}
                    className="py-2 px-2 rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 font-bold text-[11px]"
                  >
                    🛑 Hozir tugatish
                  </button>
                  <button
                    onClick={handleCancelContest}
                    className="py-2 px-2 rounded-xl bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 font-bold text-[11px]"
                  >
                    ❌ Bekor qilish
                  </button>
                </div>

                {activeContest.status === 'ended' && (
                  <button
                    onClick={handleApproveContestResults}
                    className="w-full mt-3 py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-black text-xs shadow-lg animate-pulse"
                  >
                    🏆 G'oliblarni tasdiqlash va e'lon qilish
                  </button>
                )}
              </div>

              {/* Suspicious Activity Warning */}
              {suspiciousUsers.length > 0 && (
                <div className="p-4 rounded-3xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800">
                  <div className="flex items-center gap-2 mb-2 text-rose-600 font-black text-xs">
                    <AlertTriangle className="w-4 h-4" />
                    <span>Shubhali harakatlar ({suspiciousUsers.length} ta)</span>
                  </div>
                  <p className="text-[10px] text-rose-700/80 mb-2">
                    Ushbu ishtirokchilar taklif qilgan odamlarning 40% dan ortig'i kanaldan chiqib ketgan:
                  </p>
                  <div className="space-y-1.5">
                    {suspiciousUsers.map((su) => (
                      <div
                        key={su.referrer_id}
                        className="flex items-center justify-between bg-white/80 dark:bg-sakura-darkcard/80 p-2 rounded-xl text-[11px]"
                      >
                        <div>
                          <span className="font-bold">
                            {su.name || `ID ${su.referrer_id}`}
                          </span>
                          <span className="text-[9px] text-rose-500 block">
                            Chiqib ketgan: {su.revoked_invites} ta ({(su.revoked_ratio * 100).toFixed(0)}%)
                          </span>
                        </div>
                        <button
                          onClick={() => handleDisqualifyUser(su.referrer_id)}
                          className="px-2 py-1 bg-rose-500 text-white text-[10px] font-bold rounded-lg shadow-xs"
                        >
                          Diskvalifikatsiya 🚫
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* User Check & Audit Search Box */}
              <div className="p-4 rounded-3xl bg-white/90 dark:bg-sakura-darkcard/90 border border-sakura-pink/30 shadow-sakura-sm">
                <h4 className="text-xs font-black text-sakura-plum dark:text-white mb-2 flex items-center gap-1.5">
                  <Search className="w-4 h-4 text-sakura-rose" />
                  <span>Ishtirokchini tekshirish / diskvalifikatsiya</span>
                </h4>
                <div className="flex gap-2 mb-2">
                  <input
                    type="text"
                    value={userCheckQuery}
                    onChange={(e) => setUserCheckQuery(e.target.value)}
                    placeholder="Telegram ID kiriting (masalan: 12345678)"
                    className="flex-1 p-2 rounded-xl bg-sakura-cream dark:bg-sakura-darkcardsoft border border-sakura-pink/40 text-xs"
                  />
                  <button
                    onClick={handleSearchUser}
                    className="px-3 py-2 bg-sakura-rose text-white font-bold text-xs rounded-xl shadow-xs"
                  >
                    Tekshirish
                  </button>
                </div>

                {userCheckData && (
                  <div className="bg-sakura-blush/30 dark:bg-sakura-darkcardsoft/40 p-3 rounded-2xl text-xs space-y-1 mt-2">
                    <div className="flex justify-between font-bold">
                      <span>Ishtirokchi:</span>
                      <span>{userCheckData.user?.first_name || userCheckData.user_id}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Ball (tasdiqlangan):</span>
                      <span className="font-black text-emerald-600">{userCheckData.confirmed_count} ta</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Chiqib ketgan:</span>
                      <span className="font-bold text-rose-500">{userCheckData.revoked_count} ta</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Kutilmoqda:</span>
                      <span>{userCheckData.pending_count} ta</span>
                    </div>
                    <button
                      onClick={() => handleDisqualifyUser(userCheckData.user_id)}
                      className="w-full mt-2 py-1.5 bg-rose-500 text-white font-bold text-xs rounded-xl shadow-xs"
                    >
                      Ushbu foydalanuvchini diskvalifikatsiya qilish 🚫
                    </button>
                  </div>
                )}
              </div>

              {/* Leaderboard Table */}
              <div className="p-4 rounded-3xl bg-white/90 dark:bg-sakura-darkcard/90 border border-sakura-pink/30 shadow-sakura-sm">
                <h4 className="text-xs font-black text-sakura-plum dark:text-white mb-2 flex items-center gap-1.5">
                  <Award className="w-4 h-4 text-sakura-rose" />
                  <span>Joriy peshqadamlar jadvali</span>
                </h4>
                <div className="space-y-1">
                  {contestLeaderboard.length === 0 ? (
                    <p className="text-[11px] text-center text-sakura-plum/60 py-3">
                      Hozircha ball to'plagan ishtirokchilar yo'q.
                    </p>
                  ) : (
                    contestLeaderboard.map((entry) => (
                      <div
                        key={entry.user_id}
                        className="flex items-center justify-between text-xs py-1.5 px-2 rounded-xl bg-sakura-cream/50 dark:bg-sakura-darkcardsoft/40"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-black w-5 text-sakura-rose">#{entry.rank}</span>
                          <span className="font-bold truncate max-w-[140px]">
                            {entry.name || `ID ${entry.user_id}`}
                            {entry.username && ` (@${entry.username})`}
                          </span>
                        </div>
                        <span className="font-black text-sakura-rose">
                          {entry.score} ball
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          ) : (
            /* No Active Contest */
            <div className="text-center py-8">
              <div className="w-16 h-16 mx-auto mb-3 rounded-full bg-sakura-blush flex items-center justify-center text-sakura-rose text-2xl">
                🌸
              </div>
              <h3 className="font-black text-base text-sakura-plum dark:text-white mb-1">
                Faol konkurs mavjud emas
              </h3>
              <p className="text-xs text-sakura-plum/70 dark:text-sakura-blush/70 mb-4 max-w-xs mx-auto">
                Kanal obunachilarini ko'paytirish va faollikni oshirish uchun yangi konkurs boshlang!
              </p>
              <button
                onClick={() => setIsContestModalOpen(true)}
                className="py-3 px-6 rounded-2xl bg-gradient-to-r from-sakura-rose to-sakura-darkrose text-white font-black text-xs shadow-sakura active:scale-95 transition-transform"
              >
                🎁 Yangi konkurs yaratish
              </button>

              {/* History Contests */}
              {historyContests.length > 0 && (
                <div className="mt-8 text-left">
                  <h4 className="text-xs font-black text-sakura-plum dark:text-white mb-2">
                    Avvalgi konkurslar tarixi:
                  </h4>
                  <div className="space-y-2">
                    {historyContests.map((hc) => (
                      <div
                        key={hc.id}
                        className="p-3 rounded-2xl bg-white/80 dark:bg-sakura-darkcard/80 border border-sakura-pink/20 text-xs"
                      >
                        <div className="flex justify-between items-center mb-1">
                          <span className="font-bold">Konkurs #{hc.id}</span>
                          <span className="text-[10px] uppercase font-bold text-sakura-plum/60">{hc.status}</span>
                        </div>
                        <div className="text-[10px] text-sakura-plum/70 space-y-0.5">
                          {contestPrizes(hc).map((prize, index) => (
                            <div key={index}>{placeBadge(index)} {prize}</div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================= STATS TAB ================= */}
      {activeAdminSubTab === 'stats' && (
        <div className="flex flex-col gap-3">
          {stats ? (
            <>
              {/* Counters Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3.5 rounded-2xl bg-white/90 dark:bg-sakura-darkcard/90 border border-sakura-pink/30 shadow-xs">
                  <div className="flex items-center gap-2 text-sakura-rose">
                    <Users className="w-4 h-4" />
                    <span className="text-[11px] font-bold">Foydalanuvchilar</span>
                  </div>
                  <span className="text-xl font-black mt-1 block">{stats.total_users} ta</span>
                  <span className="text-[10px] text-sakura-plum/60">+ {stats.new_users_this_week} bu hafta</span>
                </div>

                <div className="p-3.5 rounded-2xl bg-white/90 dark:bg-sakura-darkcard/90 border border-sakura-pink/30 shadow-xs">
                  <div className="flex items-center gap-2 text-sakura-rose">
                    <ShoppingBag className="w-4 h-4" />
                    <span className="text-[11px] font-bold">Jami buyurtmalar</span>
                  </div>
                  <span className="text-xl font-black mt-1 block">{stats.total_orders} ta</span>
                  <span className="text-[10px] text-sakura-plum/60">{stats.new_orders} ta kutilmoqda</span>
                </div>
              </div>

              {/* Orders per day chart */}
              <div className="p-4 rounded-3xl bg-white/90 dark:bg-sakura-darkcard/90 border border-sakura-pink/30 shadow-sakura-sm">
                <h4 className="text-xs font-black text-sakura-plum dark:text-white mb-2 flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-sakura-rose" />
                  <span>Oxirgi 7 kunlik buyurtmalar:</span>
                </h4>
                <div className="flex items-end justify-between h-24 pt-4 px-2">
                  {stats.orders_per_day.map((d, i) => {
                    const maxVal = Math.max(...stats.orders_per_day.map((x) => x.count), 1);
                    const heightPercent = Math.max((d.count / maxVal) * 100, 15);
                    return (
                      <div key={i} className="flex flex-col items-center flex-1">
                        <div
                          style={{ height: `${heightPercent}%` }}
                          className="w-4 rounded-t-md bg-gradient-to-t from-sakura-pink to-sakura-rose"
                        />
                        <span className="text-[9px] text-sakura-plum/60 mt-1">{d.date}</span>
                        <span className="text-[9px] font-bold text-sakura-rose">{d.count}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Top Viewed Products */}
              <div className="p-4 rounded-3xl bg-white/90 dark:bg-sakura-darkcard/90 border border-sakura-pink/30 shadow-sakura-sm">
                <h4 className="text-xs font-black text-sakura-plum dark:text-white mb-2 flex items-center gap-1.5">
                  <Eye className="w-4 h-4 text-sakura-rose" />
                  <span>Eng ko'p ko'rilgan mahsulotlar:</span>
                </h4>
                <div className="space-y-1.5">
                  {stats.top_viewed_products.map((p, idx) => (
                    <div key={p.id} className="flex items-center justify-between text-xs py-1">
                      <span className="truncate pr-2">
                        {idx + 1}. {p.title}
                      </span>
                      <span className="font-bold text-sakura-rose shrink-0">{p.views} marta</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-center py-4">Statistika yuklanmoqda...</p>
          )}
        </div>
      )}

      {/* ================= BROADCAST TAB ================= */}
      {activeAdminSubTab === 'broadcast' && (
        <div className="p-4 rounded-3xl bg-white/90 dark:bg-sakura-darkcard/90 border border-sakura-pink/30 shadow-sakura-sm">
          <h4 className="text-xs font-black text-sakura-plum dark:text-white mb-2 flex items-center gap-1.5">
            <Send className="w-4 h-4 text-sakura-rose" />
            <span>{t.broadcastMessage}</span>
          </h4>
          <p className="text-[11px] text-sakura-plum/70 dark:text-sakura-blush/70 mb-3">
            Xabar botdagi barcha mijozlarga xavfsiz (sekundiga ~25 ta tezlikda) yuboriladi.
          </p>

          <textarea
            rows={4}
            value={broadcastText}
            onChange={(e) => setBroadcastText(e.target.value)}
            placeholder="Xabar matni... 🌸 Masalan: Yangi jempirlar kolleksiyasi keldi!"
            className="w-full p-3 rounded-2xl bg-sakura-cream dark:bg-sakura-darkcardsoft border border-sakura-pink/40 text-xs text-sakura-plum dark:text-white focus:outline-none focus:ring-1 focus:ring-sakura-rose resize-none mb-3"
          />

          {broadcastStatus && (
            <p className="text-xs font-bold text-emerald-600 mb-2">{broadcastStatus}</p>
          )}

          <button
            onClick={handleSendBroadcast}
            disabled={isBroadcasting || !broadcastText.trim()}
            className="w-full py-3 rounded-2xl bg-sakura-rose text-white font-black text-xs shadow-sakura active:scale-95 disabled:opacity-50"
          >
            {isBroadcasting ? "Tarqatilmoqda..." : "Yuborish 📣"}
          </button>
        </div>
      )}

      {/* ================= ADD/EDIT PRODUCT MODAL ================= */}
      {isProductModalOpen && (
        <dialog
          ref={productDialog}
          aria-labelledby="product-editor-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!isSubmitting && !isUploadingPhoto) setIsProductModalOpen(false);
          }}
          className="fixed inset-x-0 bottom-0 top-auto m-auto mb-0 max-h-[calc(100dvh-1rem)] w-[calc(100%_-_1rem)] max-w-md overflow-y-auto rounded-t-3xl border border-sakura-pink/30 bg-white px-4 pt-5 text-sakura-plum shadow-sakura-lg backdrop:bg-black/60 backdrop:backdrop-blur-sm dark:bg-sakura-darkcard dark:text-white sm:inset-0 sm:m-auto sm:rounded-3xl"
        >
            <h3 id="product-editor-title" tabIndex={-1} className="mb-4 text-lg font-bold text-sakura-plum focus:outline-none dark:text-white">
              {editingProduct ? 'Mahsulotni tahrirlash' : t.addNewProduct}
            </h3>

            <form
              className="space-y-4 text-sm"
              onSubmit={(event) => { event.preventDefault(); void handleSaveProduct(false); }}
            >
              <section aria-labelledby="product-editor-photos">
                <h4 id="product-editor-photos" className="mb-2 font-semibold">Mahsulot rasmlari</h4>
                <div className="flex gap-2 overflow-x-auto pb-2">
                  {photos.map((photo, index) => (
                    <div key={`${photo}-${index}`} className="w-28 shrink-0 overflow-hidden rounded-xl border border-sakura-pink/35">
                      <div className="relative aspect-[4/5] bg-sakura-blush">
                        <img src={getMediaUrl(photo)} alt={`Mahsulot rasmi ${index + 1}`} className="h-full w-full object-cover" />
                        {index === 0 && <span className="absolute left-1 top-1 rounded bg-white px-1.5 py-0.5 text-xs font-semibold text-sakura-darkrose">Muqova</span>}
                      </div>
                      <div className="flex justify-between">
                        <button type="button" onClick={() => movePhoto(index, index - 1)} disabled={index === 0} aria-label={`${index + 1}-rasmni oldinga ko'chirish`} className="grid h-10 w-9 place-items-center text-sakura-plum disabled:opacity-30 dark:text-sakura-blush"><ArrowLeft size={15} /></button>
                        <button type="button" onClick={() => movePhoto(index, index + 1)} disabled={index === photos.length - 1} aria-label={`${index + 1}-rasmni keyinga ko'chirish`} className="grid h-10 w-9 place-items-center text-sakura-plum disabled:opacity-30 dark:text-sakura-blush"><ArrowRight size={15} /></button>
                        <button type="button" onClick={() => setPhotos((current) => current.filter((_, imageIndex) => imageIndex !== index))} aria-label={`${index + 1}-rasmni olib tashlash`} className="grid h-10 w-9 place-items-center text-sakura-darkrose dark:text-sakura-pink"><Trash2 size={15} /></button>
                      </div>
                      {index !== 0 && <button type="button" onClick={() => movePhoto(index, 0)} className="min-h-9 w-full border-t border-sakura-pink/20 text-xs font-semibold text-sakura-darkrose dark:text-sakura-pink">Muqova qilish</button>}
                    </div>
                  ))}

                  {photos.length < 15 && (
                    <label className="flex min-h-28 w-28 shrink-0 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-sakura-darkrose/50 text-center text-xs font-semibold text-sakura-darkrose focus-within:ring-2 focus-within:ring-sakura-rose dark:text-sakura-pink">
                    <Upload size={19} />
                    <span>{isUploadingPhoto ? 'Yuklanmoqda…' : 'Rasm qo‘shish'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={handlePhotoUpload}
                      disabled={isUploadingPhoto}
                    />
                    </label>
                  )}
                </div>
              </section>

              <label className="block space-y-1.5 font-semibold">
                <span>Mahsulot nomi</span>
                <input type="text" required minLength={2} maxLength={255} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Oq chinni likopcha" className={EDITOR_FIELD} />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="min-w-0 space-y-1.5 font-semibold">
                  <span>Yangi narxi (so‘m)</span>
                  <input type="text" inputMode="numeric" value={price} onChange={(event) => setPrice(event.target.value)} placeholder="99 000" className={EDITOR_FIELD} />
                </label>
                <label className="min-w-0 space-y-1.5 font-semibold">
                  <span>Eski narxi (so‘m)</span>
                  <input type="text" inputMode="numeric" value={oldPrice} onChange={(event) => setOldPrice(event.target.value)} className={EDITOR_FIELD} />
                </label>
                <label className="min-w-0 space-y-1.5 font-semibold">
                  <span>Toifa</span>
                  <select value={category} onChange={(event) => setCategory(event.target.value)} className={EDITOR_FIELD}>
                    {categories.filter((entry) => entry.slug !== 'idish').map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                    <option value="idish">Idish-tovoq</option>
                  </select>
                </label>
                <label className="min-w-0 space-y-1.5 font-semibold">
                  <span>Og‘irligi (g)</span>
                  <input type="number" min={0} max={100000} inputMode="numeric" value={weightGrams} onChange={(event) => setWeightGrams(event.target.value)} className={EDITOR_FIELD} />
                </label>
              </div>

              {category === 'idish' ? (
                <div className="grid grid-cols-2 gap-3">
                  <label className="col-span-2 space-y-1.5 font-semibold">
                    <span>O‘lchami yoki diametri</span>
                    <input type="text" maxLength={80} value={dimensions} onChange={(event) => setDimensions(event.target.value)} placeholder="Ø 24 sm" className={EDITOR_FIELD} />
                  </label>
                  <label className="min-w-0 space-y-1.5 font-semibold">
                    <span>Sig‘imi (ml)</span>
                    <input type="number" min={1} max={100000} inputMode="numeric" value={capacityMl} onChange={(event) => setCapacityMl(event.target.value)} className={EDITOR_FIELD} />
                  </label>
                  <label className="min-w-0 space-y-1.5 font-semibold">
                    <span>To‘plamdagi dona</span>
                    <input type="number" min={1} max={1000} inputMode="numeric" value={pieces} onChange={(event) => setPieces(event.target.value)} className={EDITOR_FIELD} />
                  </label>
                </div>
              ) : (
                <label className="block space-y-1.5 font-semibold">
                  <span>Razmerlar</span>
                  <input type="text" value={sizes} onChange={(event) => setSizes(event.target.value)} placeholder="S, M, L" className={EDITOR_FIELD} />
                </label>
              )}

              <label className="block space-y-1.5 font-semibold">
                <span>Ranglar</span>
                <input type="text" value={colors} onChange={(event) => setColors(event.target.value)} placeholder="Pushti, oq" className={EDITOR_FIELD} />
              </label>
              <label className="block space-y-1.5 font-semibold">
                <span>Tavsif</span>
                <textarea rows={3} maxLength={5000} value={description} onChange={(event) => setDescription(event.target.value)} className={EDITOR_FIELD} />
              </label>

              <div className="sticky bottom-0 border-t border-sakura-pink/25 bg-white pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] dark:bg-sakura-darkcard">
                <div role="alert" className={editorError ? 'mb-2 text-sm text-rose-800 dark:text-sakura-pink' : 'sr-only'}>{editorError}</div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setIsProductModalOpen(false)} disabled={isSubmitting || isUploadingPhoto} className="min-h-11 rounded-xl px-2 text-xs font-semibold text-sakura-plum dark:text-sakura-blush">{t.cancel}</button>
                  {(!editingProduct || editingProduct.is_draft) && (
                    <button type="button" onClick={() => void handleSaveProduct(true)} disabled={isSubmitting || isUploadingPhoto} className="min-h-11 flex-1 rounded-xl border border-sakura-pink/50 px-2 text-xs font-bold text-sakura-darkrose disabled:opacity-60 dark:text-sakura-pink">Qoralamani saqlash</button>
                  )}
                  <button type="submit" disabled={isSubmitting || isUploadingPhoto} className="min-h-11 flex-1 rounded-xl bg-sakura-darkrose px-2 text-sm font-semibold text-white disabled:opacity-60">
                    {isSubmitting ? 'Saqlanmoqda…' : editingProduct && !editingProduct.is_draft ? t.save : "Katalogda e'lon qilish"}
                  </button>
                </div>
              </div>
            </form>
        </dialog>
      )}

      {/* ================= CREATE CONTEST MODAL ================= */}
      {isContestModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-sm bg-white dark:bg-sakura-darkcard rounded-3xl p-5 shadow-sakura-lg border border-sakura-pink/40 animate-scale-in my-8 max-h-[90vh] overflow-y-auto">
            <h3 className="text-base font-black text-sakura-plum dark:text-white mb-1 flex items-center gap-2">
              <Gift className="w-5 h-5 text-sakura-rose" />
              <span>Yangi konkurs yaratish 🌸</span>
            </h3>
            <p className="text-[11px] text-sakura-plum/70 dark:text-sakura-blush/70 mb-4">
              Sovg'alarni va davomiylik muddatini belgilang.
            </p>

            <form onSubmit={handleCreateContest} className="flex flex-col gap-2.5 text-xs">
              <div>
                <label className="font-bold block mb-1 text-sakura-plum dark:text-white">
                  🥇 1-o'rin sovg'asi
                </label>
                <input
                  type="text"
                  required
                  value={cPrize1}
                  onChange={(e) => setCPrize1(e.target.value)}
                  placeholder="Masalan: 500.000 so'mlik vaucher yoki jempir 🌸"
                  className="w-full p-2.5 rounded-xl bg-sakura-cream dark:bg-sakura-darkcardsoft border border-sakura-pink/40"
                />
              </div>

              <div>
                <label className="font-bold block mb-1 text-sakura-plum dark:text-white">
                  🥈 2-o'rin sovg'asi
                </label>
                <input
                  type="text"
                  required
                  value={cPrize2}
                  onChange={(e) => setCPrize2(e.target.value)}
                  placeholder="Masalan: 300.000 so'mlik vaucher 🎀"
                  className="w-full p-2.5 rounded-xl bg-sakura-cream dark:bg-sakura-darkcardsoft border border-sakura-pink/40"
                />
              </div>

              <div>
                <label className="font-bold block mb-1 text-sakura-plum dark:text-white">
                  🥉 3-o'rin sovg'asi
                </label>
                <input
                  type="text"
                  required
                  value={cPrize3}
                  onChange={(e) => setCPrize3(e.target.value)}
                  placeholder="Masalan: Pushti scarf yoki sumka ✨"
                  className="w-full p-2.5 rounded-xl bg-sakura-cream dark:bg-sakura-darkcardsoft border border-sakura-pink/40"
                />
              </div>

              <div>
                <label className="font-bold block mb-1 text-sakura-plum dark:text-white">
                  ⏳ Davomiyligi (kun)
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {[3, 5, 7, 14].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setCDurationDays(d)}
                      className={`py-2 rounded-xl text-xs font-bold transition-all ${
                        cDurationDays === d
                          ? 'bg-sakura-rose text-white shadow-xs'
                          : 'bg-sakura-cream dark:bg-sakura-darkcardsoft border border-sakura-pink/30'
                      }`}
                    >
                      {d} kun
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-sakura-blush/30 dark:bg-sakura-darkcardsoft/40 border border-sakura-pink/20 mt-1">
                <input
                  type="checkbox"
                  id="onlyNewSubscribers"
                  checked={cOnlyNewSubscribers}
                  onChange={(e) => setCOnlyNewSubscribers(e.target.checked)}
                  className="accent-sakura-rose w-4 h-4 rounded"
                />
                <label htmlFor="onlyNewSubscribers" className="text-[11px] font-bold text-sakura-plum dark:text-white cursor-pointer">
                  Faqat yangi obunachilar hisoblansin (tavsiya etiladi) 🔒
                </label>
              </div>

              <div className="flex gap-2 mt-3">
                <button
                  type="button"
                  onClick={() => setIsContestModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-sakura-pink/30 font-bold"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={isCreatingContest}
                  className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-sakura-rose to-sakura-darkrose text-white font-black shadow-sakura disabled:opacity-50"
                >
                  {isCreatingContest ? 'Yaratilmoqda...' : "Boshlash 🚀"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= EDIT PRIZES MODAL ================= */}
      {isEditPrizesModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-sm bg-white dark:bg-sakura-darkcard rounded-3xl p-5 shadow-sakura-lg border border-sakura-pink/40 animate-scale-in my-8">
            <h3 className="text-base font-black text-sakura-plum dark:text-white mb-2">
              Sovg'alarni o'zgartirish ✏️
            </h3>

            <form onSubmit={handleUpdatePrizes} className="flex flex-col gap-2.5 text-xs">
              <div>
                <label className="font-bold block mb-1">🥇 1-o'rin sovg'asi</label>
                <input
                  type="text"
                  required
                  value={editP1}
                  onChange={(e) => setEditP1(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-sakura-cream dark:bg-sakura-darkcardsoft border border-sakura-pink/40"
                />
              </div>

              <div>
                <label className="font-bold block mb-1">🥈 2-o'rin sovg'asi</label>
                <input
                  type="text"
                  required
                  value={editP2}
                  onChange={(e) => setEditP2(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-sakura-cream dark:bg-sakura-darkcardsoft border border-sakura-pink/40"
                />
              </div>

              <div>
                <label className="font-bold block mb-1">🥉 3-o'rin sovg'asi</label>
                <input
                  type="text"
                  required
                  value={editP3}
                  onChange={(e) => setEditP3(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-sakura-cream dark:bg-sakura-darkcardsoft border border-sakura-pink/40"
                />
              </div>

              <div className="flex gap-2 mt-3">
                <button
                  type="button"
                  onClick={() => setIsEditPrizesModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-sakura-pink/30 font-bold"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-sakura-rose text-white font-black shadow-sakura"
                >
                  {t.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

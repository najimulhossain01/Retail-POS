import { useState, useEffect, useMemo, useRef } from "react";
import { Plus, Printer, AlertTriangle, RefreshCw } from "lucide-react";
import { Product, ProductInput } from "../types";
import {
  fetchProducts,
  createProduct,
  updateProduct,
  deleteProduct,
} from "../services/inventoryService";
import { StatsGrid } from "../components/StatGrid";
import { ProductTable } from "../components/ProductTable";
import { ProductModal } from "../components/ProductModal";
import { ReorderListModal } from "../components/ReorderListModal";
import { BulkPrintLabelsModal } from "../components/BulkPrintLabelsModal";
import { useDbRefresh } from "../../../hooks/useDbRefresh";

export function InventoryPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [isReorderModalOpen, setIsReorderModalOpen] = useState(false);
  const [isBulkPrintOpen, setIsBulkPrintOpen] = useState(false);
  const [notification, setNotification] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const lastErrorRef = useRef<string | null>(null);
  const notificationTimerRef = useRef<NodeJS.Timeout | null>(null);

  const showNotification = (type: "success" | "error", message: string) => {
    if (notificationTimerRef.current) {
      clearTimeout(notificationTimerRef.current);
    }
    setNotification({ type, message });
    notificationTimerRef.current = setTimeout(() => {
      setNotification(null);
      notificationTimerRef.current = null;
    }, 4000);
  };

  useEffect(() => {
    return () => {
      if (notificationTimerRef.current) {
        clearTimeout(notificationTimerRef.current);
      }
    };
  }, []);

  const loadData = async () => {
    try {
      const data = await fetchProducts();
      setProducts(data);
      if (lastErrorRef.current) {
        lastErrorRef.current = null;
        setNotification(null);
      }
    } catch (err: any) {
      console.error("Failed to load inventory products:", err);
      const errMsg = typeof err === "string" ? err : err?.message || String(err) || "Failed to load products from database.";
      if (lastErrorRef.current !== errMsg) {
        lastErrorRef.current = errMsg;
        showNotification("error", errMsg);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Real-time synchronization on DB update events and polling
  useDbRefresh(loadData, 2500);

  // Available unique categories
  const categories = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.category && p.category.trim()) {
        set.add(p.category.trim());
      }
    });
    return Array.from(set).sort();
  }, [products]);

  // Filtered products based on search term & category
  const filteredProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products.filter((p) => {
      const matchesCategory =
        categoryFilter === "ALL" ||
        (p.category || "").toLowerCase() === categoryFilter.toLowerCase();
      if (!matchesCategory) return false;

      if (!term) return true;
      const name = (p.name || "").toLowerCase();
      const barcode = (p.barcode || "").toLowerCase();
      const batch = (p.batch_no || "").toLowerCase();
      const cat = (p.category || "").toLowerCase();
      const hsn = (p.hsn_code || "").toLowerCase();
      return (
        name.includes(term) ||
        barcode.includes(term) ||
        batch.includes(term) ||
        cat.includes(term) ||
        hsn.includes(term)
      );
    });
  }, [products, search, categoryFilter]);

  const handleOpenAddModal = () => {
    setEditingProduct(null);
    setIsProductModalOpen(true);
  };

  const handleOpenEditModal = (product: Product) => {
    setEditingProduct(product);
    setIsProductModalOpen(true);
  };

  const handleSaveProduct = async (payload: ProductInput) => {
    try {
      if (editingProduct) {
        await updateProduct(editingProduct.id, payload);
        showNotification("success", `✓ Updated "${payload.name}" successfully.`);
      } else {
        await createProduct(payload);
        showNotification("success", `✓ Added "${payload.name}" to inventory.`);
      }
      setIsProductModalOpen(false);
      setEditingProduct(null);
      await loadData();
    } catch (err: any) {
      console.error("Error saving product:", err);
      const errMsg = typeof err === "string" ? err : err?.message || String(err) || "Failed to save product.";
      showNotification("error", errMsg);
      throw err;
    }
  };

  const handleDeleteProduct = async (id: number) => {
    const target = products.find((p) => p.id === id);
    const confirmMsg = target
      ? `Are you sure you want to delete "${target.name}"?`
      : "Are you sure you want to delete this product?";
    if (!window.confirm(confirmMsg)) {
      return;
    }

    try {
      await deleteProduct(id);
      showNotification("success", `✓ Deleted product from inventory.`);
      await loadData();
    } catch (err: any) {
      console.error("Error deleting product:", err);
      showNotification("error", err?.message || "Failed to delete product.");
    }
  };

  const lowStockCount = products.filter(
    (p) => p.stock <= (p.reorder_threshold ?? 0)
  ).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      {/* Top Notification Banner */}
      {notification && (
        <div
          className={notification.type === "error" ? "error-banner" : "success-banner"}
          style={{
            margin: "0 0 10px 0",
            padding: "8px 14px",
            borderRadius: "4px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontWeight: 600,
            fontSize: "0.86rem",
            background: notification.type === "error" ? "#fee2e2" : "#ecfdf5",
            color: notification.type === "error" ? "#991b1b" : "#065f46",
            border: `1px solid ${notification.type === "error" ? "#fca5a5" : "#6ee7b7"}`,
          }}
        >
          <span>{notification.message}</span>
          <button
            type="button"
            onClick={() => setNotification(null)}
            style={{
              background: "transparent",
              border: "none",
              cursor: "pointer",
              fontWeight: 700,
              color: "inherit",
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Top Summary Stats */}
      <StatsGrid
        products={products}
        onLowStockClick={() => setIsReorderModalOpen(true)}
      />

      {/* Main Table Card */}
      <div className="card list-card" style={{ flex: 1, padding: 14, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {/* Header toolbar */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
            marginBottom: "12px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flex: 1, minWidth: "280px" }}>
            <input
              type="text"
              className="search-input"
              placeholder="Search by barcode, item name, batch no, or category..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: 1 }}
            />

            {categories.length > 0 && (
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                style={{
                  height: "36px",
                  padding: "0 10px",
                  borderRadius: "4px",
                  border: "1px solid #cbd5e1",
                  fontSize: "0.85rem",
                  background: "#ffffff",
                  color: "#1e293b",
                  fontWeight: 500,
                }}
              >
                <option value="ALL">All Categories ({products.length})</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <button
              type="button"
              className="btn secondary-btn"
              onClick={() => setIsBulkPrintOpen(true)}
              title="Print barcode label stickers for items in bulk"
              style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
            >
              <Printer size={15} />
              Print Bulk Labels
            </button>

            <button
              type="button"
              className="btn secondary-btn"
              onClick={() => setIsReorderModalOpen(true)}
              title="View low-stock products and generate purchase orders"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                borderColor: lowStockCount > 0 ? "#fca5a5" : undefined,
                color: lowStockCount > 0 ? "#991b1b" : undefined,
                background: lowStockCount > 0 ? "#fff1f2" : undefined,
              }}
            >
              <AlertTriangle size={15} />
              Low Stock Reorder
              {lowStockCount > 0 && (
                <span
                  style={{
                    background: "#b91c1c",
                    color: "#ffffff",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    padding: "1px 6px",
                    borderRadius: "10px",
                  }}
                >
                  {lowStockCount}
                </span>
              )}
            </button>

            <button
              type="button"
              className="btn primary-btn add-product-btn"
              onClick={handleOpenAddModal}
              style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
            >
              <Plus size={16} />
              Add New Product
            </button>

            <button
              type="button"
              className="btn-icon"
              onClick={loadData}
              title="Refresh inventory from database"
              style={{
                width: "36px",
                height: "36px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                borderRadius: "4px",
                cursor: "pointer",
              }}
            >
              <RefreshCw size={15} />
            </button>
          </div>
        </div>

        {/* Product Table with built-in pagination, batch status, TSPL label modal, and actions */}
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
          {loading ? (
            <div style={{ textAlign: "center", padding: "40px", color: "#64748b" }}>
              Loading inventory products...
            </div>
          ) : (
            <ProductTable
              products={filteredProducts}
              allProducts={products}
              searchTerm={search}
              onEdit={handleOpenEditModal}
              onDelete={handleDeleteProduct}
            />
          )}
        </div>
      </div>

      {/* Product Modal for Add / Edit */}
      {isProductModalOpen && (
        <ProductModal
          editingProduct={editingProduct}
          existingProducts={products}
          title={editingProduct ? "Edit Inventory Product" : "Register New Product"}
          submitButtonText={editingProduct ? "Update Product" : "Save Product (Enter)"}
          onSave={handleSaveProduct}
          onClose={() => {
            setIsProductModalOpen(false);
            setEditingProduct(null);
          }}
        />
      )}

      {/* Low Stock & Purchase Reorder Modal */}
      {isReorderModalOpen && (
        <ReorderListModal
          isOpen={isReorderModalOpen}
          onClose={() => setIsReorderModalOpen(false)}
          products={products}
          allProducts={products}
          onEdit={handleOpenEditModal}
          onDelete={handleDeleteProduct}
        />
      )}

      {/* Bulk Barcode Label Printing Modal */}
      {isBulkPrintOpen && (
        <BulkPrintLabelsModal
          isOpen={isBulkPrintOpen}
          onClose={() => setIsBulkPrintOpen(false)}
          products={products}
        />
      )}
    </div>
  );
}

export default InventoryPage;

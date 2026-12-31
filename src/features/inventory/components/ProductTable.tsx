import React, { useState, useEffect, useMemo } from "react";
import { Product } from "../types";
import { getBatchStatusMap } from "../utils/batchUtils";
import { Pagination } from "../../../components/common/Pagination";
import { PrintLabelModal } from "./PrintLabelModal";

interface ProductTableProps {
    products: Product[];
    allProducts?: Product[];
    searchTerm?: string;
    onEdit: (product: Product) => void;
    onDelete: (id: number) => void;
}

export const ProductTable: React.FC<ProductTableProps> = ({
    products,
    allProducts,
    searchTerm,
    onEdit,
    onDelete,
}) => {
    const [currentPage, setCurrentPage] = useState(1);
    const [pageSize, setPageSize] = useState(50);
    const [labelProduct, setLabelProduct] = useState<Product | null>(null);

    // Reset to first page only when the search term changes
    useEffect(() => {
        setCurrentPage(1);
    }, [searchTerm]);

    const totalItems = products.length;
    const totalPages = Math.ceil(totalItems / pageSize) || 1;

    // Clamp current page if total pages reduced below current page
    useEffect(() => {
        if (currentPage > totalPages) {
            setCurrentPage(Math.max(1, totalPages));
        }
    }, [currentPage, totalPages]);

    const safePage = Math.min(Math.max(1, currentPage), totalPages);
    const startIndex = (safePage - 1) * pageSize;
    const paginatedProducts = products.slice(startIndex, startIndex + pageSize);

    const handlePageSizeChange = (newSize: number) => {
        setPageSize(newSize);
        setCurrentPage(1);
    };

    const statusMap = useMemo(() => {
        const sourceList = allProducts && allProducts.length > 0 ? allProducts : products;
        return getBatchStatusMap(sourceList);
    }, [allProducts, products]);

    return (
        <>
            <div className="table-responsive">
                <table className="product-table">
                    <thead>
                        <tr>
                            <th>Barcode</th>
                            <th>Product Name</th>
                            <th>Batch No</th>
                            <th>Batch Status</th>
                            <th>MRP</th>
                            <th>Cost Rate</th>
                            <th>Selling Rate</th>
                            <th>Stock</th>
                            <th>HSN</th>
                            <th>GST %</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {paginatedProducts.map((item) => {
                            const batchStatus = statusMap.get(item.id) || "New Stock";
                            return (
                                <tr key={item.id}>
                                    <td>
                                        <code className="barcode-tag">{item.barcode || "-"}</code>
                                    </td>
                                    <td className="font-semibold">
                                        {item.name}
                                        {item.stock <= 0 ? (
                                            <span
                                                className="out-of-stock-badge"
                                                style={{
                                                    marginLeft: "8px",
                                                    padding: "2px 6px",
                                                    borderRadius: "4px",
                                                    fontSize: "0.72rem",
                                                    fontWeight: 700,
                                                    background: "#fee2e2",
                                                    color: "#b91c1c",
                                                    border: "1px solid #fca5a5",
                                                }}
                                            >
                                                Out of Stock
                                            </span>
                                        ) : (item.stock || 0) <= (item.reorder_threshold ?? 0) ? (
                                            <span className="low-stock-badge">Low Stock</span>
                                        ) : null}
                                    </td>
                                    <td>{item.batch_no || "-"}</td>
                                    <td>
                                        <span
                                            className={`stock-status-badge ${batchStatus === "New Stock" ? "new-stock" : "old-stock"
                                                }`}
                                        >
                                            {batchStatus}
                                        </span>
                                    </td>
                                    <td>{typeof item.mrp === "number" && item.mrp > 0 ? `₹ ${item.mrp.toFixed(2)}` : "-"}</td>
                                    <td style={{ color: "#475569", fontWeight: 500 }}>
                                        {typeof item.cost_price === "number" && item.cost_price > 0 ? `₹ ${item.cost_price.toFixed(2)}` : "-"}
                                    </td>
                                    <td className="price-tag">₹ {(typeof item.price === "number" ? item.price : Number(item.price || 0)).toFixed(2)}</td>
                                    <td>{item.stock}</td>
                                    <td>{item.hsn_code || "-"}</td>
                                    <td>{item.gst_rate ?? 0}%</td>
                                    <td>
                                        <div className="action-buttons">
                                            <button
                                                className="btn-icon"
                                                style={{
                                                    background: "#f0fdf4",
                                                    color: "#166534",
                                                    border: "1px solid #bbf7d0",
                                                    padding: "4px 8px",
                                                    borderRadius: "4px",
                                                    fontWeight: 600,
                                                    fontSize: "0.78rem",
                                                    cursor: "pointer",
                                                }}
                                                onClick={() => setLabelProduct(item)}
                                                title="Print Barcode Label (TSPL)"
                                            >
                                                🏷️ Label
                                            </button>
                                            <button
                                                className="btn-icon edit-btn"
                                                onClick={() => onEdit(item)}
                                                title="Edit"
                                            >
                                                Edit
                                            </button>
                                            <button
                                                className="btn-icon delete-btn"
                                                onClick={() => onDelete(item.id)}
                                                title="Delete"
                                            >
                                                Delete
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            <Pagination
                currentPage={safePage}
                totalPages={totalPages}
                pageSize={pageSize}
                totalItems={totalItems}
                onPageChange={setCurrentPage}
                onPageSizeChange={handlePageSizeChange}
            />

            {labelProduct && (
                <PrintLabelModal
                    product={labelProduct}
                    onClose={() => setLabelProduct(null)}
                />
            )}
        </>
    );
};
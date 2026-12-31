import React, { useState, useEffect, useRef, KeyboardEvent } from "react";
import { Product } from "../../inventory/types";
import { fetchProductByBarcode } from "../../inventory/services/inventoryService";

interface BarcodeSearchProps {
    products: Product[];
    onAddToCart: (product: Product) => void;
    onError: (msg: string) => void;
    todayBillsCount?: number;
}

export const FOCUS_SEARCH_EVENT = "retail_sathi_focus_search";

export function focusProductSearch() {
    window.dispatchEvent(new CustomEvent(FOCUS_SEARCH_EVENT));
    setTimeout(() => {
        window.dispatchEvent(new CustomEvent(FOCUS_SEARCH_EVENT));
    }, 20);
}

export const BarcodeSearch: React.FC<BarcodeSearchProps> = ({
    products,
    onAddToCart,
    onError,
    todayBillsCount,
}) => {
    const [quickSearch, setQuickSearch] = useState("");
    const [showDropdown, setShowDropdown] = useState(false);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const focusSearch = () => {
        if (searchInputRef.current) {
            searchInputRef.current.focus();
        }
        setTimeout(() => {
            searchInputRef.current?.focus();
        }, 15);
    };

    useEffect(() => {
        focusSearch();

        const handleFocusSearchEvent = () => {
            focusSearch();
        };
        window.addEventListener(FOCUS_SEARCH_EVENT, handleFocusSearchEvent);

        const handleWindowClick = (e: MouseEvent) => {
            const target = e.target as HTMLElement | null;
            if (!target) return;

            // Check if user clicked an interactive input, navigation link, sidebar, modal dialog, or checkout panel
            const isInteractive =
                target.tagName === "INPUT" ||
                target.tagName === "TEXTAREA" ||
                target.tagName === "SELECT" ||
                target.tagName === "A" ||
                target.isContentEditable ||
                target.closest("a") !== null ||
                target.closest(".sidebar") !== null ||
                target.closest(".modal-overlay") !== null ||
                target.closest(".modal-backdrop") !== null ||
                target.closest(".modal-content") !== null ||
                target.closest(".checkout-card") !== null ||
                target.closest(".pos-right") !== null;

            // If user clicked inside an interactive element, link, sidebar, modal, or checkout, do NOT steal focus
            if (isInteractive) {
                return;
            }

            // If user clicked anywhere else on the billing page background, cart table, or buttons, restore focus to search bar
            focusSearch();
        };

        const handleKeyDownGlobal = (e: globalThis.KeyboardEvent) => {
            // F2 or Escape key shortcut to refocus search bar anytime
            if (e.key === "F2" || (e.key === "Escape" && document.activeElement !== searchInputRef.current)) {
                e.preventDefault();
                focusSearch();
            } else if (
                e.key === "Enter" &&
                document.activeElement &&
                document.activeElement.tagName === "INPUT" &&
                document.activeElement !== searchInputRef.current
            ) {
                const active = document.activeElement as HTMLElement;
                // Don't intercept Enter inside modal dialogs
                if (
                    active.closest(".modal-overlay") ||
                    active.closest(".modal-backdrop") ||
                    active.closest(".modal-content")
                ) {
                    return;
                }
                // Pressing Enter in non-search inputs completes editing and returns focus to search bar
                e.preventDefault();
                active.blur();
                focusSearch();
            } else if (
                !e.ctrlKey &&
                !e.altKey &&
                !e.metaKey &&
                e.key.length === 1 &&
                document.activeElement !== searchInputRef.current
            ) {
                const active = document.activeElement as HTMLElement | null;
                const isTypingField =
                    active &&
                    (active.tagName === "INPUT" ||
                        active.tagName === "TEXTAREA" ||
                        active.tagName === "SELECT" ||
                        active.isContentEditable ||
                        active.closest(".modal-backdrop") ||
                        active.closest(".modal-content") ||
                        active.closest(".checkout-card") ||
                        active.closest(".pos-right"));

                // If user scans barcode while focus was on table or background, redirect focus to search input
                if (!isTypingField) {
                    searchInputRef.current?.focus();
                }
            }
        };

        window.addEventListener("click", handleWindowClick);
        window.addEventListener("keydown", handleKeyDownGlobal);

        return () => {
            window.removeEventListener(FOCUS_SEARCH_EVENT, handleFocusSearchEvent);
            window.removeEventListener("click", handleWindowClick);
            window.removeEventListener("keydown", handleKeyDownGlobal);
        };
    }, []);

    const searchMatches = quickSearch.trim()
        ? products
            .filter((p) => {
                const term = quickSearch.trim().toLowerCase();
                const name = (p.name || "").toLowerCase();
                const barcode = (p.barcode || "").toLowerCase();
                const batch = (p.batch_no || "").toLowerCase();
                return name.includes(term) || barcode.includes(term) || batch.includes(term);
            })
            .slice(0, 8)
        : [];

    const lastScanTimeRef = useRef(0);
    const lastScanTermRef = useRef("");

    function selectProduct(product: Product) {
        const now = Date.now();
        if (now - lastScanTimeRef.current < 250 && lastScanTermRef.current === String(product.id)) {
            return;
        }
        lastScanTimeRef.current = now;
        lastScanTermRef.current = String(product.id);

        onAddToCart(product);
        setQuickSearch("");
        if (searchInputRef.current) {
            searchInputRef.current.value = "";
        }
        setShowDropdown(false);
        focusSearch();
    }

    async function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
        if (e.key === "Enter" && quickSearch.trim()) {
            e.preventDefault();
            const cleanRaw = quickSearch.replace(/[\r\n\t]/g, "").trim();
            const term = cleanRaw.toLowerCase();
            const now = Date.now();

            if (!term) return;

            // Ignore rapid duplicate scan / Enter keybounce (e.g. within 250ms for same term)
            if (term === lastScanTermRef.current && now - lastScanTimeRef.current < 250) {
                return;
            }
            lastScanTimeRef.current = now;
            lastScanTermRef.current = term;

            // 1. Exact match by barcode, name, or batch
            let matched =
                products.find((p) => {
                    const b = (p.barcode || "").trim().toLowerCase();
                    const n = (p.name || "").trim().toLowerCase();
                    const bn = (p.batch_no || "").trim().toLowerCase();
                    return b === term || n === term || bn === term;
                }) ||
                // 2. Partial match
                products.find((p) => {
                    const b = (p.barcode || "").toLowerCase();
                    const n = (p.name || "").toLowerCase();
                    const bn = (p.batch_no || "").toLowerCase();
                    return (
                        (b && b.includes(term)) ||
                        (n && n.includes(term)) ||
                        (bn && bn.includes(term))
                    );
                });

            // 3. Direct DB lookup fallback if in-memory list was not yet refreshed
            if (!matched) {
                try {
                    const directMatch = await fetchProductByBarcode(cleanRaw);
                    if (directMatch) {
                        matched = directMatch;
                    }
                } catch (err) {
                    console.warn("Direct DB barcode lookup failed:", err);
                }
            }

            if (matched) {
                onAddToCart(matched);
                setQuickSearch("");
                if (searchInputRef.current) {
                    searchInputRef.current.value = "";
                }
                setShowDropdown(false);
            } else {
                onError(`No product found for barcode / batch / name: "${cleanRaw}"`);
            }
            focusSearch();
        }
    }

    return (
        <div className="card pos-search-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                <label htmlFor="quickSearch" className="font-semibold" style={{ margin: 0 }}>
                    Scan Barcode or Select Product:
                </label>
                {todayBillsCount !== undefined && (
                    <div
                        style={{
                            fontSize: "0.78rem",
                            fontWeight: 700,
                            color: "#103c6b",
                            background: "linear-gradient(to bottom, #edf5fe 0%, #d2e4fc 100%)",
                            border: "1px solid #7092be",
                            padding: "2px 8px",
                            borderRadius: "3px",
                            boxShadow: "inset 0 1px 0 #ffffff",
                        }}
                    >
                        Today's Bills: <strong>{todayBillsCount}</strong>
                    </div>
                )}
            </div>
            <div className="search-dropdown-wrapper">
                <input
                    ref={searchInputRef}
                    id="quickSearch"
                    type="text"
                    className="search-input barcode-search"
                    placeholder="Scan Barcode, batch no, or type product name to search..."
                    value={quickSearch}
                    onChange={(e) => {
                        setQuickSearch(e.target.value);
                        setShowDropdown(true);
                    }}
                    onFocus={() => setShowDropdown(true)}
                    onBlur={() => setTimeout(() => setShowDropdown(false), 200)}
                    onKeyDown={handleKeyDown}
                    autoFocus
                />

                {showDropdown && searchMatches.length > 0 && (
                    <div className="search-dropdown">
                        {searchMatches.map((p) => (
                            <div
                                key={p.id}
                                className={`dropdown-item ${p.stock <= 0 ? "out-of-stock" : ""}`}
                                onMouseDown={() => selectProduct(p)}
                            >
                                <div className="item-info">
                                    <span className="dropdown-title">{p.name}</span>
                                    <span className="dropdown-sub">
                                        Barcode: {p.barcode || "N/A"} | Batch: {p.batch_no || "N/A"} | Category: {p.category}
                                    </span>
                                </div>
                                <div className="item-meta">
                                    <span className="dropdown-price">₹{p.price.toFixed(2)}</span>
                                    <span
                                        className={`dropdown-stock ${p.stock <= (p.reorder_threshold ?? 0) ? "low" : ""
                                            }`}
                                    >
                                        Stock: {p.stock}
                                    </span>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};
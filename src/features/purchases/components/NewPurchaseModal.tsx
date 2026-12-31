import React, { useState, useEffect } from 'react';
import { Plus, Trash2, Search, PackageCheck, AlertCircle } from 'lucide-react';
import { CreatePurchaseInput, PurchaseItemInput, Supplier } from '../../../types/purchase';
import { fetchProducts } from '../../inventory/services/inventoryService';
import { fetchSuppliers } from '../services/purchaseService';
import { Product } from '../../inventory/types';

interface NewPurchaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (payload: CreatePurchaseInput) => Promise<void>;
}

export const NewPurchaseModal: React.FC<NewPurchaseModalProps> = ({
  isOpen,
  onClose,
  onSave,
}) => {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [supplierName, setSupplierName] = useState('');
  const [supplierGst, setSupplierGst] = useState('');
  const [supplierContact, setSupplierContact] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [status, setStatus] = useState<'Received' | 'Pending'>('Received');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<PurchaseItemInput[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Product quick-search picker state
  const [productSearch, setProductSearch] = useState('');
  const [showProductDropdown, setShowProductDropdown] = useState(false);

  useEffect(() => {
    if (isOpen) {
      // Auto-load available suppliers & products
      fetchSuppliers().then(setSuppliers).catch(console.error);
      fetchProducts().then(setProducts).catch(console.error);

      // Default fields
      setSupplierName('');
      setSupplierGst('');
      setSupplierContact('');
      setInvoiceNo(`INV-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`);
      setPurchaseDate(new Date().toISOString().split('T')[0]);
      setStatus('Received');
      setNotes('');
      setItems([]);
      setError(null);
      setProductSearch('');
      setShowProductDropdown(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  // Handle supplier selection
  const handleSupplierSelect = (name: string) => {
    setSupplierName(name);
    const found = suppliers.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (found) {
      if (found.gst_no) setSupplierGst(found.gst_no);
      if (found.contact_no) setSupplierContact(found.contact_no);
    }
  };

  // Add selected product to purchase item list
  const handleAddProduct = (prod: Product) => {
    const costPrice = Number(prod.cost_price) || Math.round(Number(prod.price) * 0.8) || 10;
    const mrp = Number(prod.mrp) || Number(prod.price) || costPrice;
    const sellingPrice = Number(prod.price) || mrp;

    const newItem: PurchaseItemInput = {
      product_id: prod.id ? Number(prod.id) : null,
      product_name: prod.name,
      barcode: prod.barcode || '',
      category: prod.category || 'General',
      batch_no: prod.batch_no || '',
      hsn_code: prod.hsn_code || '',
      purchase_price: costPrice,
      mrp: mrp,
      selling_price: sellingPrice,
      gst_rate: Number(prod.gst_rate) || 5,
      quantity: 10,
      subtotal: costPrice * 10,
    };

    setItems((prev) => [...prev, newItem]);
    setProductSearch('');
    setShowProductDropdown(false);
  };

  // Add custom manual item
  const handleAddManualItem = () => {
    const newItem: PurchaseItemInput = {
      product_id: null,
      product_name: productSearch.trim() || 'New Inward Product',
      barcode: '',
      category: 'General',
      batch_no: '',
      hsn_code: '',
      purchase_price: 100,
      mrp: 120,
      selling_price: 110,
      gst_rate: 5,
      quantity: 1,
      subtotal: 100,
    };
    setItems((prev) => [...prev, newItem]);
    setProductSearch('');
    setShowProductDropdown(false);
  };

  // Update item field
  const handleUpdateItem = (index: number, field: keyof PurchaseItemInput, value: any) => {
    setItems((prev) => {
      const copy = [...prev];
      const item = { ...copy[index], [field]: value };

      if (field === 'quantity' || field === 'purchase_price') {
        const q = Number(field === 'quantity' ? value : item.quantity) || 0;
        const p = Number(field === 'purchase_price' ? value : item.purchase_price) || 0;
        item.subtotal = Math.round(q * p * 100) / 100;
      }

      copy[index] = item;
      return copy;
    });
  };

  // Remove line item
  const handleRemoveItem = (index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  // Calculations
  const totalUnits = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const totalCost = items.reduce((sum, item) => sum + (Number(item.subtotal) || 0), 0);

  const filteredProducts = products.filter(
    (p) =>
      p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
      (p.barcode && p.barcode.toLowerCase().includes(productSearch.toLowerCase()))
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!supplierName.trim()) {
      setError('Please provide a Supplier / Distributor name.');
      return;
    }
    if (!invoiceNo.trim()) {
      setError('Please provide a Vendor Invoice / PO Number.');
      return;
    }
    if (items.length === 0) {
      setError('Please add at least one line item to this purchase invoice.');
      return;
    }

    try {
      setIsSubmitting(true);
      await onSave({
        supplier_name: supplierName.trim(),
        invoice_no: invoiceNo.trim(),
        purchase_date: purchaseDate,
        gst_no: supplierGst.trim(),
        contact_no: supplierContact.trim(),
        status,
        notes: notes.trim(),
        items,
      });
      onClose();
    } catch (err: any) {
      console.error('Save purchase error:', err);
      setError(err?.message || 'Failed to record purchase order.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '960px', width: '95vw', maxHeight: '92vh', display: 'flex', flexDirection: 'column' }}
      >
        <div className="modal-header">
          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <PackageCheck size={20} color="#1d4ed8" />
              New Purchase & Stock Inward Entry
            </h2>
            <div className="hint-text">
              Record vendor procurement and immediately replenish local inventory stock
            </div>
          </div>
          <button className="close-btn" type="button" onClick={onClose}>
            ✕
          </button>
        </div>

        {error && (
          <div className="error-banner" style={{ margin: '10px 16px 0' }}>
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
          <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
            {/* Vendor & Invoice Details */}
            <div
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '6px',
                padding: '14px',
                marginBottom: '16px',
              }}
            >
              <h3 style={{ fontSize: '0.88rem', fontWeight: 700, margin: '0 0 10px', color: '#0f172a' }}>
                1. Vendor & Invoice Information
              </h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label htmlFor="suppName">Supplier Name *</label>
                  <input
                    id="suppName"
                    type="text"
                    list="supplier-suggestions"
                    placeholder="e.g. Metro Wholesale Distributors"
                    value={supplierName}
                    onChange={(e) => handleSupplierSelect(e.target.value)}
                    required
                  />
                  <datalist id="supplier-suggestions">
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.company_name ? `${s.name} (${s.company_name})` : s.name}
                      </option>
                    ))}
                  </datalist>
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label htmlFor="suppPhone">Supplier Contact Phone</label>
                  <input
                    id="suppPhone"
                    type="tel"
                    placeholder="e.g. 9820011223"
                    value={supplierContact}
                    onChange={(e) => setSupplierContact(e.target.value)}
                  />
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label htmlFor="suppGst">Supplier GSTIN</label>
                  <input
                    id="suppGst"
                    type="text"
                    placeholder="e.g. 27AABCM1234F1Z1"
                    value={supplierGst}
                    onChange={(e) => setSupplierGst(e.target.value.toUpperCase())}
                  />
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label htmlFor="invNumber">Vendor Invoice / PO No *</label>
                  <input
                    id="invNumber"
                    type="text"
                    placeholder="e.g. INV-2026-9042"
                    value={invoiceNo}
                    onChange={(e) => setInvoiceNo(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label htmlFor="poDate">Purchase Date *</label>
                  <input
                    id="poDate"
                    type="date"
                    value={purchaseDate}
                    onChange={(e) => setPurchaseDate(e.target.value)}
                    required
                  />
                </div>

                <div className="form-group" style={{ margin: 0 }}>
                  <label htmlFor="poStatus">Inward Status *</label>
                  <select
                    id="poStatus"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as 'Received' | 'Pending')}
                    style={{ height: '34px' }}
                  >
                    <option value="Received">Received (Increments Stock Immediately)</option>
                    <option value="Pending">Pending (Awaiting Delivery - No Stock Update)</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Line Items Procurement Section */}
            <div style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h3 style={{ fontSize: '0.88rem', fontWeight: 700, margin: 0, color: '#0f172a' }}>
                  2. Line Items ({items.length} Products)
                </h3>
                <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                  Select existing product or enter custom barcode
                </span>
              </div>

              {/* Product Search & Quick Add */}
              <div style={{ position: 'relative', marginBottom: '12px' }}>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <div style={{ position: 'relative', flex: 1 }}>
                    <Search
                      size={15}
                      style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }}
                    />
                    <input
                      type="text"
                      placeholder="Type product name or scan barcode to add..."
                      value={productSearch}
                      onChange={(e) => {
                        setProductSearch(e.target.value);
                        setShowProductDropdown(true);
                      }}
                      onFocus={() => setShowProductDropdown(true)}
                      style={{ paddingLeft: '32px' }}
                    />
                  </div>
                  {productSearch.trim() && (
                    <button
                      type="button"
                      className="btn secondary-btn"
                      onClick={handleAddManualItem}
                      style={{ whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 4 }}
                    >
                      <Plus size={14} /> Add as New Product
                    </button>
                  )}
                </div>

                {/* Dropdown suggestions */}
                {showProductDropdown && productSearch.trim().length > 0 && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      backgroundColor: '#ffffff',
                      border: '1px solid #cbd5e1',
                      borderRadius: '4px',
                      maxHeight: '200px',
                      overflowY: 'auto',
                      zIndex: 50,
                      boxShadow: '0 4px 6px -1px rgba(0,0,0,0.1)',
                    }}
                  >
                    {filteredProducts.length > 0 ? (
                      filteredProducts.slice(0, 10).map((prod) => (
                        <div
                          key={prod.id || prod.barcode}
                          onClick={() => handleAddProduct(prod)}
                          style={{
                            padding: '8px 12px',
                            cursor: 'pointer',
                            display: 'flex',
                            justifyContent: 'space-between',
                            borderBottom: '1px solid #f1f5f9',
                          }}
                          onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f1f5f9')}
                          onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '#ffffff')}
                        >
                          <div>
                            <span className="font-semibold" style={{ fontSize: '0.86rem' }}>
                              {prod.name}
                            </span>
                            <span style={{ fontSize: '0.75rem', color: '#64748b', marginLeft: 8 }}>
                              Barcode: {prod.barcode || '—'}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.82rem', color: '#16a34a', fontWeight: 600 }}>
                            Cost: ₹{prod.cost_price || 0} | Stock: {prod.stock || 0}
                          </div>
                        </div>
                      ))
                    ) : (
                      <div
                        style={{ padding: '10px', fontSize: '0.84rem', color: '#64748b', textAlign: 'center' }}
                      >
                        Product not found.{' '}
                        <button
                          type="button"
                          onClick={handleAddManualItem}
                          style={{ color: '#2563eb', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 600 }}
                        >
                          Click here to add "{productSearch}" as new product
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Items Table */}
              <div className="table-responsive" style={{ maxHeight: '240px', overflowY: 'auto' }}>
                <table className="product-table" style={{ fontSize: '0.82rem' }}>
                  <thead>
                    <tr>
                      <th style={{ width: '22%' }}>Product Name</th>
                      <th style={{ width: '13%' }}>Barcode</th>
                      <th style={{ width: '10%' }}>Batch</th>
                      <th style={{ width: '9%', textAlign: 'center' }}>Inward Qty</th>
                      <th style={{ width: '11%', textAlign: 'right' }}>Unit Cost (₹)</th>
                      <th style={{ width: '11%', textAlign: 'right' }}>Sale Price (₹)</th>
                      <th style={{ width: '7%', textAlign: 'center' }}>GST %</th>
                      <th style={{ width: '12%', textAlign: 'right' }}>Subtotal (₹)</th>
                      <th style={{ width: '5%', textAlign: 'center' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.length === 0 ? (
                      <tr>
                        <td colSpan={9} style={{ textAlign: 'center', padding: '24px', color: '#64748b' }}>
                          No line items added yet. Search or scan a product above to add to this purchase.
                        </td>
                      </tr>
                    ) : (
                      items.map((item, idx) => (
                        <tr key={idx}>
                          <td>
                            <input
                              type="text"
                              value={item.product_name}
                              onChange={(e) => handleUpdateItem(idx, 'product_name', e.target.value)}
                              style={{ width: '100%', fontSize: '0.8rem', padding: '3px 6px' }}
                              required
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              value={item.barcode || ''}
                              onChange={(e) => handleUpdateItem(idx, 'barcode', e.target.value)}
                              placeholder="Barcode"
                              style={{ width: '100%', fontSize: '0.8rem', padding: '3px 6px' }}
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              value={item.batch_no || ''}
                              onChange={(e) => handleUpdateItem(idx, 'batch_no', e.target.value)}
                              placeholder="Batch"
                              style={{ width: '100%', fontSize: '0.8rem', padding: '3px 6px' }}
                            />
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={item.quantity}
                              onChange={(e) => handleUpdateItem(idx, 'quantity', parseInt(e.target.value, 10) || 1)}
                              style={{ width: '56px', textAlign: 'center', fontSize: '0.8rem', padding: '3px 4px' }}
                              required
                            />
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={item.purchase_price}
                              onChange={(e) => handleUpdateItem(idx, 'purchase_price', parseFloat(e.target.value) || 0)}
                              style={{ width: '70px', textAlign: 'right', fontSize: '0.8rem', padding: '3px 4px' }}
                              required
                            />
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={item.selling_price}
                              onChange={(e) => handleUpdateItem(idx, 'selling_price', parseFloat(e.target.value) || 0)}
                              style={{ width: '70px', textAlign: 'right', fontSize: '0.8rem', padding: '3px 4px' }}
                              required
                            />
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <select
                              value={item.gst_rate || 0}
                              onChange={(e) => handleUpdateItem(idx, 'gst_rate', parseFloat(e.target.value) || 0)}
                              style={{ height: '26px', fontSize: '0.78rem', padding: '1px' }}
                            >
                              <option value="0">0%</option>
                              <option value="5">5%</option>
                              <option value="12">12%</option>
                              <option value="18">18%</option>
                              <option value="28">28%</option>
                            </select>
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 600 }}>
                            ₹{Number(item.subtotal || 0).toFixed(2)}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(idx)}
                              style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', padding: 2 }}
                              title="Remove item"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Notes & Summary Footer */}
            <div style={{ display: 'flex', gap: '16px', alignItems: 'flex-start' }}>
              <div style={{ flex: 1 }}>
                <label htmlFor="poNotes" style={{ fontSize: '0.8rem', color: '#475569', fontWeight: 600 }}>
                  Procurement Notes / Transport Details:
                </label>
                <textarea
                  id="poNotes"
                  placeholder="e.g. Received via Blue Dart Logistics, LR No: 90214. Checked condition OK."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  style={{ width: '100%', height: '54px', fontSize: '0.82rem', padding: '6px' }}
                />
              </div>

              <div
                style={{
                  background: '#f1f5f9',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  padding: '10px 16px',
                  minWidth: '240px',
                  textAlign: 'right',
                }}
              >
                <div style={{ fontSize: '0.82rem', color: '#64748b' }}>
                  Total Items: <strong>{items.length}</strong> | Total Units: <strong>{totalUnits}</strong>
                </div>
                <div style={{ fontSize: '1.25rem', fontWeight: 800, color: '#0f172a', marginTop: 4 }}>
                  Total Amount: ₹{totalCost.toFixed(2)}
                </div>
              </div>
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn secondary-btn" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </button>
            <button type="submit" className="btn primary-btn" disabled={isSubmitting || items.length === 0}>
              {isSubmitting ? 'Recording Inward...' : 'CONFIRM INWARD PURCHASE'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

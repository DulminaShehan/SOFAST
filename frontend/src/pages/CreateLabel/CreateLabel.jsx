import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import JsBarcode from 'jsbarcode';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import api from '../../services/api';
import { encodeMotherland, encodeMotherlandNumber } from '../../utils/motherland';
import './CreateLabel.css';

const LABEL_SIZE_PRESETS = [
  { id: '38x25', label: '38mm × 25mm (Standard Thermal)', width: 38, height: 25 },
  { id: '50x25', label: '50mm × 25mm (Medium Thermal)', width: 50, height: 25 },
  { id: '50x30', label: '50mm × 30mm (Retail Sticker)', width: 50, height: 30 },
  { id: '60x40', label: '60mm × 40mm (Shelf / Box Label)', width: 60, height: 40 },
  { id: '70x35', label: '70mm × 35mm (Wide Shelf Label)', width: 70, height: 35 },
  { id: 'custom', label: 'Custom Dimensions (mm)', width: 50, height: 30 },
];

const fmtMoney = (n) =>
  Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Validate barcode value against selected format (CODE128 or EAN13).
 */
export function validateBarcodeValue(value, format) {
  const clean = String(value || '').trim();
  if (!clean) {
    return { valid: false, message: 'Item has no barcode or item code to encode.' };
  }

  if (format === 'EAN13') {
    if (!/^\d{12,13}$/.test(clean)) {
      return {
        valid: false,
        message: `EAN-13 requires 12 or 13 numeric digits (current value: "${clean}"). Switch to Code 128 for alphanumeric or shorter codes.`,
      };
    }
    if (clean.length === 13) {
      let sum = 0;
      for (let i = 0; i < 12; i++) {
        const d = parseInt(clean[i], 10);
        sum += i % 2 === 0 ? d : d * 3;
      }
      const expectedCheck = (10 - (sum % 10)) % 10;
      const actualCheck = parseInt(clean[12], 10);
      if (expectedCheck !== actualCheck) {
        return {
          valid: false,
          message: `Invalid EAN-13 check digit (expected ${expectedCheck}, got ${actualCheck}) for "${clean}". Switch to Code 128 if using internal barcodes.`,
        };
      }
    }
    return { valid: true, value: clean };
  }

  // CODE128 supports ASCII 0-127
  if (!/^[\x20-\x7E]+$/.test(clean)) {
    return { valid: false, message: 'Code 128 supports standard ASCII characters only.' };
  }
  return { valid: true, value: clean };
}

/**
 * SVG Barcode renderer powered by JsBarcode
 */
function BarcodeSvg({ value, format, widthMm, heightMm }) {
  const svgRef = useRef(null);

  useEffect(() => {
    if (!svgRef.current || !value) return;
    try {
      const barHeight = Math.max(20, Math.min(48, Math.round(heightMm * 1.05)));
      const barWidth = widthMm <= 40 ? 1.2 : widthMm <= 55 ? 1.45 : 1.7;
      const fontSize = widthMm <= 40 ? 9 : 11;

      JsBarcode(svgRef.current, value, {
        format: format === 'EAN13' ? 'EAN13' : 'CODE128',
        width: barWidth,
        height: barHeight,
        displayValue: true,
        fontSize,
        margin: 1,
        background: '#ffffff',
        lineColor: '#000000',
      });
    } catch {
      // handled by validation state
    }
  }, [value, format, widthMm, heightMm]);

  return (
    <svg
      ref={svgRef}
      style={{ maxWidth: '100%', height: 'auto', display: 'block' }}
    />
  );
}

function CreateLabel() {
  const navigate = useNavigate();

  // Master Data
  const [itemsList, setItemsList] = useState([]);
  const [searchCode, setSearchCode] = useState('');
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const autocompleteRef = useRef(null);
  const codeInputRef = useRef(null);

  // Selected Item (read-only from Item Master)
  const [selectedItem, setSelectedItem] = useState(null);

  // Label Settings
  const [sizePreset, setSizePreset] = useState('50x30');
  const [customWidth, setCustomWidth] = useState('50');
  const [customHeight, setCustomHeight] = useState('30');
  const [copies, setCopies] = useState('1');
  const [barcodeType, setBarcodeType] = useState('CODE128');

  // Display Options
  const [showCode, setShowCode] = useState(true);
  const [showDescription, setShowDescription] = useState(true);
  const [showSupplierCode, setShowSupplierCode] = useState(true);
  const [showSellingPrice, setShowSellingPrice] = useState(true);
  const [showDiscount, setShowDiscount] = useState(true);
  const [showPurchasePrice, setShowPurchasePrice] = useState(true);

  // Preview & Feedback
  const [previewGenerated, setPreviewGenerated] = useState(false);
  const [notification, setNotification] = useState(null);

  // Lookup Modal
  const [showItemModal, setShowItemModal] = useState(false);
  const [modalSearch, setModalSearch] = useState('');

  useEffect(() => {
    fetchItems();
  }, []);

  useEffect(() => {
    const handleOutside = (e) => {
      if (autocompleteRef.current && !autocompleteRef.current.contains(e.target)) {
        setSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const fetchItems = async () => {
    try {
      const res = await api.get('/items?limit=10000');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setItemsList(res.data.data);
      }
    } catch {
      // ignore
    }
  };

  const activeDimensions = useMemo(() => {
    if (sizePreset === 'custom') {
      return {
        width: Math.max(20, Math.min(150, Number(customWidth) || 50)),
        height: Math.max(15, Math.min(150, Number(customHeight) || 30)),
      };
    }
    const found = LABEL_SIZE_PRESETS.find((p) => p.id === sizePreset) || LABEL_SIZE_PRESETS[2];
    return { width: found.width, height: found.height };
  }, [sizePreset, customWidth, customHeight]);

  const itemSuggestions = useMemo(() => {
    const q = searchCode.trim().toLowerCase();
    if (!q) return itemsList.slice(0, 25);
    return itemsList
      .filter(
        (it) =>
          String(it.code || '').toLowerCase().includes(q) ||
          String(it.description || '').toLowerCase().includes(q) ||
          String(it.barcode || it.barCode || '').toLowerCase().includes(q)
      )
      .slice(0, 25);
  }, [searchCode, itemsList]);

  const filteredModalItems = useMemo(() => {
    const q = modalSearch.trim().toLowerCase();
    if (!q) return itemsList.slice(0, 80);
    return itemsList
      .filter(
        (it) =>
          String(it.code || '').toLowerCase().includes(q) ||
          String(it.description || '').toLowerCase().includes(q) ||
          String(it.barcode || it.barCode || '').toLowerCase().includes(q)
      )
      .slice(0, 80);
  }, [modalSearch, itemsList]);

  const selectItem = async (rawItem) => {
    if (!rawItem) return;
    let item = rawItem;
    try {
      const res = await api.get(`/items/${encodeURIComponent(rawItem.code)}?silent=true`);
      if (res.data?.success && res.data?.data) {
        item = res.data.data;
      }
    } catch {
      // use local item fallback
    }

    const barcodeVal = String(item.barcode || item.barCode || item.code || '').trim();
    const supplierCodeVal = String(item.supplierCode || item.suppCode || '').trim();
    const discountVal = Number(item.discountPercentage ?? 0);
    const purchasePriceVal = Number(item.costPrice ?? item.lastGrnPrice ?? item.averageCost ?? 0);
    const sellingPriceVal = Number(item.sellingPrice ?? item.finalSellingPrice ?? 0);

    setSelectedItem({
      code: item.code || '',
      description: item.description || '',
      barcode: barcodeVal,
      supplierCode: supplierCodeVal,
      discount: discountVal,
      purchasePrice: purchasePriceVal,
      sellingPrice: sellingPriceVal,
      location: item.location || item.rackBin || 'Main Store',
      // Pre-computed MOTHERLAND secret-coded strings
      secretSupplierCode: supplierCodeVal ? encodeMotherland(supplierCodeVal) : '-',
      secretSellingPrice: encodeMotherlandNumber(sellingPriceVal),
      secretDiscount: encodeMotherlandNumber(discountVal),
      secretPurchasePrice: encodeMotherlandNumber(purchasePriceVal),
    });
    setSearchCode(item.code || '');
    setSuggestionsOpen(false);
    setNotification(null);
    setPreviewGenerated(true);
  };

  const handleCodeLookup = async (rawQuery) => {
    const q = String(rawQuery || '').trim();
    if (!q) return;
    const ql = q.toLowerCase();
    const localMatch = itemsList.find(
      (it) =>
        String(it.code || '').trim().toLowerCase() === ql ||
        String(it.barcode || it.barCode || '').trim().toLowerCase() === ql
    );
    if (localMatch) {
      await selectItem(localMatch);
      return;
    }
    try {
      const res = await api.get(`/items/check/${encodeURIComponent(q)}`);
      if (res.data?.exists && res.data?.data) {
        await selectItem(res.data.data);
        return;
      }
    } catch {
      // ignore
    }
    setNotification({ type: 'error', message: `Item '${q}' not found in Item Master.` });
  };

  const handleCodeKeyDown = (e) => {
    if (suggestionsOpen && itemSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveSuggestionIdx((p) => Math.min(p + 1, itemSuggestions.length - 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveSuggestionIdx((p) => Math.max(p - 1, 0));
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const exact = itemsList.find(
          (it) =>
            String(it.code || '').trim().toLowerCase() === searchCode.trim().toLowerCase() ||
            String(it.barcode || it.barCode || '').trim().toLowerCase() === searchCode.trim().toLowerCase()
        );
        const target = exact || itemSuggestions[activeSuggestionIdx] || itemSuggestions[0];
        if (target) selectItem(target);
        return;
      }
      if (e.key === 'Escape') {
        setSuggestionsOpen(false);
        return;
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      handleCodeLookup(searchCode);
    }
  };

  const barcodeValidation = useMemo(() => {
    if (!selectedItem) return { valid: false, message: 'Select an item to preview barcode.' };
    return validateBarcodeValue(selectedItem.barcode, barcodeType);
  }, [selectedItem, barcodeType]);

  const handleGeneratePreview = () => {
    if (!selectedItem) {
      setNotification({ type: 'error', message: 'Please select an Item Code first.' });
      codeInputRef.current?.focus();
      return;
    }
    if (!barcodeValidation.valid) {
      setNotification({ type: 'error', message: barcodeValidation.message });
      return;
    }
    setNotification({ type: 'success', message: `Label preview updated for ${selectedItem.code}.` });
    setPreviewGenerated(true);
  };

  const parsedCopies = Math.max(1, Math.min(1000, parseInt(copies, 10) || 0));

  const handlePrintLabels = () => {
    if (!selectedItem) {
      setNotification({ type: 'error', message: 'Please select an Item Code first.' });
      return;
    }
    if (!barcodeValidation.valid) {
      setNotification({ type: 'error', message: barcodeValidation.message });
      return;
    }
    const numCopies = parseInt(copies, 10);
    if (!numCopies || numCopies < 1 || numCopies > 1000) {
      setNotification({ type: 'error', message: 'Number of Labels must be between 1 and 1000.' });
      return;
    }
    setPreviewGenerated(true);
    setNotification(null);
    setTimeout(() => {
      window.print();
    }, 120);
  };

  const handleClear = () => {
    setSelectedItem(null);
    setSearchCode('');
    setCopies('1');
    setBarcodeType('CODE128');
    setSizePreset('50x30');
    setShowCode(true);
    setShowDescription(true);
    setShowSupplierCode(true);
    setShowSellingPrice(true);
    setShowDiscount(true);
    setShowPurchasePrice(true);
    setPreviewGenerated(false);
    setNotification(null);
    setTimeout(() => codeInputRef.current?.focus(), 40);
  };

  const descFontSize = activeDimensions.width <= 40 ? '8px' : '9.5px';
  const metaFontSize = activeDimensions.width <= 40 ? '7px' : '8.2px';
  const codeFontSize = activeDimensions.width <= 40 ? '7.5px' : '8.5px';

  const renderLabelCardContent = () => {
    const secretParts = [
      showSupplierCode ? selectedItem.secretSupplierCode : null,
      showSellingPrice ? selectedItem.secretSellingPrice : null,
      showDiscount ? selectedItem.secretDiscount : null,
      showPurchasePrice ? selectedItem.secretPurchasePrice : null,
    ].filter((v) => v !== null && v !== '');

    return (
      <>
        {showDescription && (
          <div className="lbl-sticker-desc" style={{ fontSize: descFontSize }}>
            {selectedItem.description}
          </div>
        )}
        <BarcodeSvg
          value={barcodeValidation.value}
          format={barcodeType}
          widthMm={activeDimensions.width}
          heightMm={Math.max(18, activeDimensions.height - 9)}
        />
        {secretParts.length > 0 && (
          <div className="lbl-sticker-secrets" style={{ fontSize: metaFontSize }}>
            {secretParts.join(' / ')}
          </div>
        )}
        {showCode && (
          <div className="lbl-sticker-code" style={{ fontSize: codeFontSize }}>
            {selectedItem.code}
          </div>
        )}
      </>
    );
  };

  return (
    <div className="lbl-window-wrapper">
      {/* Dynamic @page rule matching selected label dimensions */}
      <style>{`
        @media print {
          @page {
            size: ${activeDimensions.width}mm ${activeDimensions.height}mm;
            margin: 0;
          }
        }
      `}</style>

      {/* Title Bar */}
      <div className="lbl-window-titlebar no-print">
        <span className="lbl-titlebar-text">SOFAST POS — Create Label (Barcode Label Printing)</span>
        <button
          type="button"
          className="lbl-titlebar-btn close"
          onClick={() => navigate('/management')}
          title="Close"
        >
          &#x2715;
        </button>
      </div>

      {/* Classic Navbar */}
      <div className="no-print">
        <ClassicNavbar activeMenu="stock-control" />
      </div>

      {/* Main Content */}
      <div className="lbl-main-content no-print">
        {/* Left Column: Item Selection + Label Settings */}
        <div className="lbl-left-col">
          {notification && (
            <div className={`lbl-notification ${notification.type}`}>{notification.message}</div>
          )}

          {/* 1. Item Selection Card */}
          <div className="lbl-card">
            <div className="lbl-card-title">
              <span>1. Item Selection (From Item Master)</span>
              <span style={{ fontSize: '11px', fontWeight: 400 }}>Read-only — does not modify stock or barcode</span>
            </div>
            <div className="lbl-card-body">
              <div className="lbl-grid-2">
                <div className="lbl-field lbl-autocomplete-wrap" ref={autocompleteRef}>
                  <label htmlFor="lbl-item-code">Item Code / Barcode</label>
                  <div className="lbl-input-group">
                    <input
                      ref={codeInputRef}
                      id="lbl-item-code"
                      type="text"
                      className="lbl-input"
                      placeholder="Type Item Code or scan barcode..."
                      value={searchCode}
                      onChange={(e) => {
                        setSearchCode(e.target.value);
                        setSuggestionsOpen(true);
                        setActiveSuggestionIdx(0);
                      }}
                      onFocus={() => setSuggestionsOpen(true)}
                      onClick={() => setSuggestionsOpen(true)}
                      onKeyDown={handleCodeKeyDown}
                      autoComplete="off"
                      autoFocus
                    />
                    <button
                      type="button"
                      className="lbl-ellipsis-btn"
                      title="Browse Item Master"
                      onClick={() => {
                        if (itemsList.length === 0) fetchItems();
                        setModalSearch('');
                        setShowItemModal(true);
                      }}
                    >
                      ...
                    </button>
                  </div>

                  {suggestionsOpen && itemSuggestions.length > 0 && (
                    <div className="lbl-autocomplete-dropdown">
                      <table className="lbl-autocomplete-table">
                        <thead>
                          <tr>
                            <th>Code</th>
                            <th>Description</th>
                            <th>Barcode</th>
                            <th style={{ textAlign: 'right' }}>Price</th>
                          </tr>
                        </thead>
                        <tbody>
                          {itemSuggestions.map((it, idx) => (
                            <tr
                              key={it._id || it.code}
                              className={idx === activeSuggestionIdx ? 'active' : ''}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                selectItem(it);
                              }}
                            >
                              <td style={{ fontWeight: 700 }}>{it.code}</td>
                              <td>{it.description}</td>
                              <td>{it.barcode || it.barCode || '-'}</td>
                              <td style={{ textAlign: 'right' }}>{fmtMoney(it.sellingPrice)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="lbl-field">
                  <label>Item Code</label>
                  <input type="text" className="lbl-input" value={selectedItem?.code || ''} readOnly placeholder="Auto-loaded" />
                </div>
              </div>

              <div className="lbl-field">
                <label>Item Description</label>
                <input type="text" className="lbl-input" value={selectedItem?.description || ''} readOnly placeholder="Auto-loaded from Item Master" />
              </div>

              <div className="lbl-grid-3">
                <div className="lbl-field">
                  <label>Barcode</label>
                  <input type="text" className="lbl-input" value={selectedItem?.barcode || ''} readOnly placeholder="Auto-loaded" />
                </div>
                <div className="lbl-field">
                  <label>Supplier Code (MOTHERLAND)</label>
                  <input
                    type="text"
                    className="lbl-input"
                    value={selectedItem ? `${selectedItem.secretSupplierCode}` : ''}
                    readOnly
                    placeholder="Auto-encoded"
                  />
                </div>
                <div className="lbl-field">
                  <label>Location</label>
                  <input type="text" className="lbl-input" value={selectedItem?.location || ''} readOnly placeholder="Auto-loaded" />
                </div>
              </div>

              <div className="lbl-grid-3">
                <div className="lbl-field">
                  <label>Selling Price (MOTHERLAND)</label>
                  <input
                    type="text"
                    className="lbl-input"
                    value={selectedItem ? selectedItem.secretSellingPrice : ''}
                    readOnly
                    placeholder="Auto-encoded"
                  />
                </div>
                <div className="lbl-field">
                  <label>Discount (MOTHERLAND)</label>
                  <input
                    type="text"
                    className="lbl-input"
                    value={selectedItem ? selectedItem.secretDiscount : ''}
                    readOnly
                    placeholder="Auto-encoded"
                  />
                </div>
                <div className="lbl-field">
                  <label>Purchase Price (MOTHERLAND)</label>
                  <input
                    type="text"
                    className="lbl-input"
                    value={selectedItem ? selectedItem.secretPurchasePrice : ''}
                    readOnly
                    placeholder="Auto-encoded"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 2. Label Settings Card */}
          <div className="lbl-card">
            <div className="lbl-card-title">
              <span>2. Label Settings</span>
            </div>
            <div className="lbl-card-body">
              <div className="lbl-grid-3">
                <div className="lbl-field">
                  <label htmlFor="lbl-size">Label Size</label>
                  <select
                    id="lbl-size"
                    className="lbl-select"
                    value={sizePreset}
                    onChange={(e) => setSizePreset(e.target.value)}
                  >
                    {LABEL_SIZE_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lbl-field">
                  <label htmlFor="lbl-copies">Number of Labels / Copies</label>
                  <input
                    id="lbl-copies"
                    type="number"
                    min="1"
                    max="1000"
                    className="lbl-input"
                    style={{ textAlign: 'right', fontWeight: 700 }}
                    value={copies}
                    onChange={(e) => setCopies(e.target.value)}
                  />
                </div>

                <div className="lbl-field">
                  <label htmlFor="lbl-barcode-type">Barcode Type</label>
                  <select
                    id="lbl-barcode-type"
                    className="lbl-select"
                    value={barcodeType}
                    onChange={(e) => setBarcodeType(e.target.value)}
                  >
                    <option value="CODE128">Code 128</option>
                    <option value="EAN13">EAN-13</option>
                  </select>
                </div>
              </div>

              {sizePreset === 'custom' && (
                <div className="lbl-grid-2">
                  <div className="lbl-field">
                    <label htmlFor="lbl-custom-w">Custom Width (mm)</label>
                    <input
                      id="lbl-custom-w"
                      type="number"
                      min="20"
                      max="150"
                      className="lbl-input"
                      value={customWidth}
                      onChange={(e) => setCustomWidth(e.target.value)}
                    />
                  </div>
                  <div className="lbl-field">
                    <label htmlFor="lbl-custom-h">Custom Height (mm)</label>
                    <input
                      id="lbl-custom-h"
                      type="number"
                      min="15"
                      max="150"
                      className="lbl-input"
                      value={customHeight}
                      onChange={(e) => setCustomHeight(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <div className="lbl-field">
                <label>Display Options</label>
                <div className="lbl-checkbox-row">
                  <label className="lbl-checkbox-label">
                    <input
                      type="checkbox"
                      checked={showDescription}
                      onChange={(e) => setShowDescription(e.target.checked)}
                    />
                    Description
                  </label>
                  <label className="lbl-checkbox-label">
                    <input
                      type="checkbox"
                      checked={showSupplierCode}
                      onChange={(e) => setShowSupplierCode(e.target.checked)}
                    />
                    Supplier Code (Secret)
                  </label>
                  <label className="lbl-checkbox-label">
                    <input
                      type="checkbox"
                      checked={showSellingPrice}
                      onChange={(e) => setShowSellingPrice(e.target.checked)}
                    />
                    Selling Price (Secret)
                  </label>
                  <label className="lbl-checkbox-label">
                    <input
                      type="checkbox"
                      checked={showDiscount}
                      onChange={(e) => setShowDiscount(e.target.checked)}
                    />
                    Discount (Secret)
                  </label>
                  <label className="lbl-checkbox-label">
                    <input
                      type="checkbox"
                      checked={showPurchasePrice}
                      onChange={(e) => setShowPurchasePrice(e.target.checked)}
                    />
                    Purchase Price (Secret)
                  </label>
                  <label className="lbl-checkbox-label">
                    <input
                      type="checkbox"
                      checked={showCode}
                      onChange={(e) => setShowCode(e.target.checked)}
                    />
                    Item Code
                  </label>
                </div>
              </div>

              {selectedItem && !barcodeValidation.valid && (
                <div className="lbl-notification error">{barcodeValidation.message}</div>
              )}

              <div className="lbl-actions-row">
                <button type="button" className="lbl-btn lbl-btn-primary" onClick={handleGeneratePreview}>
                  Generate Preview
                </button>
                <button
                  type="button"
                  className="lbl-btn lbl-btn-success"
                  disabled={!selectedItem || !barcodeValidation.valid}
                  onClick={handlePrintLabels}
                >
                  Print Labels ({parsedCopies})
                </button>
                <button type="button" className="lbl-btn" onClick={handleClear}>
                  Clear
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Live Label Preview */}
        <div className="lbl-right-col">
          <div className="lbl-card" style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
            <div className="lbl-card-title">
              <span>3. Live Label Preview</span>
              <span style={{ fontSize: '11px', fontWeight: 400 }}>
                {activeDimensions.width}mm × {activeDimensions.height}mm | {barcodeType} | {parsedCopies} Copy(s)
              </span>
            </div>

            <div className="lbl-card-body" style={{ flex: 1 }}>
              <div className="lbl-preview-stage">
                {selectedItem && previewGenerated && barcodeValidation.valid ? (
                  <>
                    <div
                      className="lbl-sticker-preview"
                      style={{
                        width: `${activeDimensions.width}mm`,
                        height: `${activeDimensions.height}mm`,
                        transform: activeDimensions.width <= 45 ? 'scale(1.35)' : 'scale(1.15)',
                        transformOrigin: 'center center',
                        margin: '16px 0',
                      }}
                    >
                      {renderLabelCardContent()}
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '10px' }}>
                      Ready to print <strong>{parsedCopies}</strong> label(s) at{' '}
                      <strong>{activeDimensions.width}mm × {activeDimensions.height}mm</strong>
                    </div>
                  </>
                ) : (
                  <div style={{ textAlign: 'center', color: '#64748b', fontSize: '12.5px' }}>
                    {selectedItem && !barcodeValidation.valid
                      ? barcodeValidation.message
                      : 'Select an Item Code on the left to generate a live barcode label preview.'}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated Print Sheet: Exact Number of Copies */}
      {selectedItem && barcodeValidation.valid && (
        <div className="lbl-print-sheet">
          {Array.from({ length: parsedCopies }).map((_, idx) => (
            <div
              key={idx}
              className={`lbl-print-label-page ${idx < parsedCopies - 1 ? 'with-break' : ''}`}
              style={{
                width: `${activeDimensions.width}mm`,
                height: `${activeDimensions.height}mm`,
              }}
            >
              {renderLabelCardContent()}
            </div>
          ))}
        </div>
      )}

      {/* Modal: Browse Item Master */}
      {showItemModal && (
        <div className="lbl-modal-overlay" onClick={() => setShowItemModal(false)}>
          <div className="lbl-modal" onClick={(e) => e.stopPropagation()}>
            <div className="lbl-modal-header">
              <span>Select Item from Item Master</span>
              <button type="button" className="lbl-modal-close" onClick={() => setShowItemModal(false)}>
                ✕
              </button>
            </div>
            <div className="lbl-modal-body">
              <input
                type="text"
                className="lbl-input"
                placeholder="Search by Item Code, Description, or Barcode..."
                value={modalSearch}
                onChange={(e) => setModalSearch(e.target.value)}
                autoFocus
              />
              <div style={{ maxHeight: '340px', overflow: 'auto', border: '1px solid #cbd5e1' }}>
                <table className="lbl-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Description</th>
                      <th>Barcode</th>
                      <th>Location</th>
                      <th style={{ textAlign: 'right' }}>Selling Price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredModalItems.map((it) => (
                      <tr
                        key={it._id || it.code}
                        style={{ cursor: 'pointer' }}
                        onClick={() => {
                          setShowItemModal(false);
                          selectItem(it);
                        }}
                      >
                        <td style={{ fontWeight: 700 }}>{it.code}</td>
                        <td>{it.description}</td>
                        <td>{it.barcode || it.barCode || '-'}</td>
                        <td>{it.location || 'Main Store'}</td>
                        <td style={{ textAlign: 'right' }}>{fmtMoney(it.sellingPrice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="lbl-modal-footer">
              <button type="button" className="lbl-btn" onClick={() => setShowItemModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default CreateLabel;

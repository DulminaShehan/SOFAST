import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import JsBarcode from 'jsbarcode';
import ClassicNavbar from '../../components/navigation/ClassicNavbar';
import api from '../../services/api';
import { encodeMotherland, encodeMotherlandNumber } from '../../utils/motherland';
import './CreateLabel.css';

// Supplier codes are saved as "SUP-001": the label shows only the encoded number part (001 -> DDM), not "SUP-"
const encodeSupplierCode = (code) => {
  const raw = String(code || '').trim();
  const stripped = raw.replace(/^SUP[\s\-_]*/i, '');
  return encodeMotherland(stripped || raw);
};

const LABEL_SIZE_PRESETS = [
  { id: '40x30', label: '40mm × 30mm (4cm × 3cm Landscape)', width: 40, height: 30 },
  { id: '38x25', label: '38mm × 25mm (Standard Thermal)', width: 38, height: 25 },
  { id: '50x25', label: '50mm × 25mm (Medium Thermal)', width: 50, height: 25 },
  { id: '50x30', label: '50mm × 30mm (Retail Sticker)', width: 50, height: 30 },
  { id: '60x40', label: '60mm × 40mm (Shelf / Box Label)', width: 60, height: 40 },
  { id: '70x35', label: '70mm × 35mm (Wide Shelf Label)', width: 70, height: 35 },
  { id: 'custom', label: 'Custom Dimensions (mm)', width: 40, height: 30 },
];

const formatGrnDate = (raw) => {
  if (!raw) return 'N/A';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return 'N/A';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  return `${dd}/${mm}/${yyyy}`;
};

// A4 sheet of 4cm x 3cm labels: 5 x 40mm = 200mm fits A4 (210mm) with the 5mm page margin.

const A4_GRID_PRESETS = [
  { id: '5x9-40x30', label: 'A4 — 4cm × 3cm Labels, 5 Columns × 9 Rows (45 labels/page)', cols: 5, widthMm: 40, heightMm: 30, gapMm: 0 },
  { id: '3x10', label: 'A4 — 3 Columns × 10 Rows (30 labels/page)', cols: 3, heightMm: 26 },
  { id: '3x8', label: 'A4 — 3 Columns × 8 Rows (24 labels/page)', cols: 3, heightMm: 33 },
  { id: '4x10', label: 'A4 — 4 Columns × 10 Rows (40 labels/page)', cols: 4, heightMm: 26 },
  { id: '2x7', label: 'A4 — 2 Columns × 7 Rows (14 labels/page)', cols: 2, heightMm: 37 },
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
function BarcodeSvg({ value, format, widthMm, heightMm, displayValue = true }) {
  const svgRef = useRef(null);

  useEffect(() => {
    if (!svgRef.current || !value) return;
    try {
      const barHeight = displayValue
        ? Math.max(20, Math.min(48, Math.round(heightMm * 1.05)))
        : Math.max(26, Math.min(44, Math.round(heightMm * 2.2)));
      const barWidth = widthMm <= 42 ? 1.25 : widthMm <= 55 ? 1.4 : 1.6;
      const fontSize = widthMm <= 42 ? 8 : 10;

      JsBarcode(svgRef.current, value, {
        format: format === 'EAN13' ? 'EAN13' : 'CODE128',
        width: barWidth,
        height: barHeight,
        displayValue,
        fontSize,
        margin: 0,
        background: '#ffffff',
        lineColor: '#000000',
      });
      // Ensure SVG stretches crisply to exact container width & height without squishing bars
      svgRef.current.setAttribute('preserveAspectRatio', 'none');
    } catch {
      // handled by validation state
    }
  }, [value, format, widthMm, heightMm, displayValue]);

  return (
    <svg
      ref={svgRef}
      className="lbl-barcode-svg"
      style={
        displayValue
          ? { maxWidth: '100%', maxHeight: '100%', height: 'auto', display: 'block' }
          : { width: '100%', height: '100%', display: 'block' }
      }
    />
  );
}

function CreateLabel() {
  const navigate = useNavigate();

  // Mode: 'single' (40mm x 30mm Product Label) or 'grn' (A4 Sheet from GRN)
  const [labelMode, setLabelMode] = useState('single');

  // Master Data
  const [itemsList, setItemsList] = useState([]);
  const [searchCode, setSearchCode] = useState('');
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const autocompleteRef = useRef(null);
  const codeInputRef = useRef(null);

  // GRN A4 Mode State
  const [grnList, setGrnList] = useState([]);
  const [grnSearchText, setGrnSearchText] = useState('');
  const [selectedGrnId, setSelectedGrnId] = useState('');
  const [selectedGrnInfo, setSelectedGrnInfo] = useState(null);
  const [grnItems, setGrnItems] = useState([]);
  const [grnLoading, setGrnLoading] = useState(false);
  const [a4GridPreset, setA4GridPreset] = useState('5x9-40x30');

  // Selected Item (read-only from Item Master)
  const [selectedItem, setSelectedItem] = useState(null);

  // Label Settings
  const [sizePreset, setSizePreset] = useState('40x30');
  const [customWidth, setCustomWidth] = useState('40');
  const [customHeight, setCustomHeight] = useState('30');
  const [copies, setCopies] = useState('1');
  // Single item mode: print the copies on an A4 sheet (45 labels per page) or on the label roll
  const [printPaper, setPrintPaper] = useState('a4');
  const [barcodeType, setBarcodeType] = useState('CODE128');

  // Display Options
  const [showCode, setShowCode] = useState(true);
  const [showDescription, setShowDescription] = useState(true);
  const [showGrnDate, setShowGrnDate] = useState(true);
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
    fetchGrns();
  }, []);

  const fetchGrns = async () => {
    try {
      const res = await api.get('/grns?limit=500');
      if (res.data?.success && Array.isArray(res.data.data)) {
        setGrnList(res.data.data);
      }
    } catch {
      // ignore
    }
  };

  const activeA4Grid = useMemo(
    () => A4_GRID_PRESETS.find((g) => g.id === a4GridPreset) || A4_GRID_PRESETS[0],
    [a4GridPreset]
  );

  const filteredGrnOptions = useMemo(() => {
    const q = grnSearchText.trim().toLowerCase();
    if (!q) return grnList;
    return grnList.filter((g) => {
      const num = String(g.grnNumber || g.no || '').toLowerCase();
      const sup = String(g.supplierName || g.supplier || '').toLowerCase();
      const inv = String(g.supplierInvoiceNo || g.invoice || '').toLowerCase();
      return num.includes(q) || sup.includes(q) || inv.includes(q);
    });
  }, [grnList, grnSearchText]);

  const handleSelectGrn = async (grnIdOrNum) => {
    setSelectedGrnId(grnIdOrNum);
    if (!grnIdOrNum) {
      setSelectedGrnInfo(null);
      setGrnItems([]);
      return;
    }

    setGrnLoading(true);
    setNotification(null);
    try {
      const res = await api.get(`/grns/${encodeURIComponent(grnIdOrNum)}`);
      const grn = res.data?.data || res.data;
      if (!grn) {
        setNotification({ type: 'error', message: 'GRN details could not be loaded.' });
        setGrnItems([]);
        return;
      }

      setSelectedGrnInfo({
        grnNumber: grn.grnNumber || String(grn.no || ''),
        date: grn.date ? new Date(grn.date).toLocaleDateString('en-CA') : '',
        supplierCode: grn.supplierCode || '',
        supplierName: grn.supplierName || grn.supplier || '',
        supplierInvoiceNo: grn.supplierInvoiceNo || grn.invoice || '',
      });

      let masterList = itemsList;
      if (!masterList || masterList.length === 0) {
        try {
          const itemsRes = await api.get('/items?limit=10000');
          if (itemsRes.data?.success && Array.isArray(itemsRes.data.data)) {
            masterList = itemsRes.data.data;
            setItemsList(masterList);
          }
        } catch {
          // fallback to empty list
        }
      }

      const itemsByCode = new Map();
      masterList.forEach((it) => {
        if (it.code) itemsByCode.set(String(it.code).trim().toLowerCase(), it);
      });

      const lines = Array.isArray(grn.lineItems) ? grn.lineItems : [];
      const mapped = lines.map((li, idx) => {
        const codeVal = String(li.code || li.itemCode || '').trim();
        const master = itemsByCode.get(codeVal.toLowerCase()) || null;
        const supplierCodeVal = String(
          grn.supplierCode || master?.supplierCode || master?.suppCode || ''
        ).trim();
        const sellingPriceVal = Number(
          (Number(li.sellingPrice) > 0 ? li.sellingPrice : null) ??
          master?.sellingPrice ??
          master?.finalSellingPrice ??
          li.unitPrice ??
          0
        );
        const rawGrnDiscount =
          li.discount !== undefined && li.discount !== null && li.discount !== ''
            ? li.discount
            : li.discountPercentage !== undefined && li.discountPercentage !== null && li.discountPercentage !== ''
              ? li.discountPercentage
              : master?.discountPercentage ?? 0;
        const discountVal = Number(rawGrnDiscount) || 0;
        const purchasePriceVal = Number(
          li.unitPrice ?? li.purchasePrice ?? master?.costPrice ?? master?.lastGrnPrice ?? 0
        );
        const qtyVal = Math.max(1, Math.round(Number(li.quantity ?? li.receivedQuantity ?? 1) || 1));

        return {
          rowKey: `${codeVal}-${idx}`,
          selected: true,
          code: codeVal,
          barcode: String(codeVal || master?.barcode || master?.barCode || '').trim(),
          description: li.description || master?.description || '',
          grnQty: Number(li.quantity ?? li.receivedQuantity ?? 0) || 0,
          labelCount: String(qtyVal),
          supplierCode: supplierCodeVal,
          sellingPrice: sellingPriceVal,
          discount: discountVal,
          purchasePrice: purchasePriceVal,
          grnDate: formatGrnDate(grn.date || grn.createdAt),
          secretSupplierCode: supplierCodeVal ? encodeSupplierCode(supplierCodeVal) : '-',
          secretSellingPrice: encodeMotherlandNumber(sellingPriceVal),
          secretDiscount: encodeMotherlandNumber(discountVal),
          secretPurchasePrice: encodeMotherlandNumber(purchasePriceVal),
        };
      });

      setGrnItems(mapped);
      if (mapped.length === 0) {
        setNotification({ type: 'error', message: 'Selected GRN has no items.' });
      }
    } catch (err) {
      setNotification({
        type: 'error',
        message: err.response?.data?.message || 'Failed to load GRN items.',
      });
      setGrnItems([]);
    } finally {
      setGrnLoading(false);
    }
  };

  const expandedGrnLabels = useMemo(() => {
    const out = [];
    grnItems.forEach((it) => {
      if (!it.selected || !it.code) return;
      const count = Math.max(0, Math.min(500, parseInt(it.labelCount, 10) || 0));
      for (let i = 0; i < count; i++) {
        out.push(it);
      }
    });
    return out;
  }, [grnItems]);

  const handlePrintGrnA4 = () => {
    if (!selectedGrnInfo) {
      setNotification({ type: 'error', message: 'Please select a GRN Number first.' });
      return;
    }
    if (expandedGrnLabels.length === 0) {
      setNotification({ type: 'error', message: 'Select at least one item with label count ≥ 1.' });
      return;
    }
    setNotification(null);
    document.body.classList.add('print-a4-mode');
    const cleanup = () => {
      document.body.classList.remove('print-a4-mode');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup, { once: true });
    requestAnimationFrame(() => {
      setTimeout(() => {
        window.print();
      }, 120);
    });
  };

  const handleClearGrn = () => {
    setSelectedGrnId('');
    setSelectedGrnInfo(null);
    setGrnItems([]);
    setGrnSearchText('');
    setNotification(null);
  };

  const renderStructuredLabel = ({
    description,
    barcodeValue,
    resolvedFormat,
    code,
    supplierSecret,
    sellingSecret,
    grnDate,
    purchaseSecret,
    discountSecret,
    widthMm,
    heightMm,
  }) => {
    const isCompact = widthMm <= 42;
    // Missing values (e.g. no GRN yet) leave the spot blank instead of printing "N/A"
    const shown = (v) => (v === 'N/A' || v === '-' ? '' : v);
    supplierSecret = shown(supplierSecret);
    sellingSecret = shown(sellingSecret);
    grnDate = shown(grnDate);
    purchaseSecret = shown(purchaseSecret);
    discountSecret = shown(discountSecret);
    return (
      <div className={`lbl-4x3-layout ${isCompact ? 'compact' : ''}`}>
        {/* 1. Part Description (top, left-aligned, up to 2 lines) */}
        {showDescription && (
          <div className="lbl-4x3-desc" title={description}>
            {description}
          </div>
        )}

        {/* Middle Row: 2. Part No Barcode (left) + 7. Supplier Code (right) */}
        <div className="lbl-4x3-mid-row">
          <div className="lbl-4x3-barcode-wrap">
            <BarcodeSvg
              value={barcodeValue}
              format={resolvedFormat}
              widthMm={Math.round(widthMm * 0.55)}
              heightMm={Math.max(14, Math.round(heightMm * 0.42))}
              displayValue={false}
            />
          </div>
          {showSupplierCode && (
            <div className="lbl-4x3-supplier">{supplierSecret || ''}</div>
          )}
        </div>

        {/* Lower Row: 3. Part Number (left) + 6a. Purchasing Price (right) */}
        <div className="lbl-4x3-code-row">
          <div className="lbl-4x3-partno">{showCode ? code : ''}</div>
          <div className="lbl-4x3-purchase">
            {showPurchasePrice ? purchaseSecret : ''}
          </div>
        </div>

        {/* Bottom Row: 4. Selling Price (left) + 5. GRN Date (next to selling price) + 6b. Discount % (right) */}
        <div className="lbl-4x3-bottom-row">
          <div className="lbl-4x3-bottom-left">
            <span className="lbl-4x3-selling">
              {showSellingPrice ? sellingSecret : ''}
            </span>
            <span className="lbl-4x3-date">
              {showGrnDate ? grnDate || '' : ''}
            </span>
          </div>
          <div className="lbl-4x3-discount">
            {showDiscount ? discountSecret : ''}
          </div>
        </div>
      </div>
    );
  };

  const renderGrnLabelContent = (it) => {
    const cellWidthMm = activeA4Grid.widthMm || (activeA4Grid.cols === 4 ? 40 : activeA4Grid.cols === 2 ? 94 : 62);
    let resolvedValue = it.code;
    let resolvedFormat = barcodeType;
    if (barcodeType === 'EAN13') {
      if (validateBarcodeValue(it.code, 'EAN13').valid) {
        resolvedValue = it.code;
      } else if (it.barcode && validateBarcodeValue(it.barcode, 'EAN13').valid) {
        resolvedValue = it.barcode;
      } else {
        resolvedFormat = 'CODE128';
      }
    }

    return renderStructuredLabel({
      description: it.description,
      barcodeValue: resolvedValue,
      resolvedFormat,
      code: it.code,
      supplierSecret: it.secretSupplierCode,
      sellingSecret: it.secretSellingPrice,
      grnDate: it.grnDate,
      purchaseSecret: it.secretPurchasePrice,
      discountSecret: it.secretDiscount,
      widthMm: cellWidthMm,
      heightMm: activeA4Grid.heightMm,
    });
  };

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
    let latestGrn = null;

    const [itemRes, grnHistRes] = await Promise.allSettled([
      api.get(`/items/${encodeURIComponent(rawItem.code)}?silent=true`),
      api.get(`/grns/item-history/${encodeURIComponent(rawItem.code)}`),
    ]);

    if (itemRes.status === 'fulfilled' && itemRes.value.data?.success && itemRes.value.data?.data) {
      item = itemRes.value.data.data;
    }

    if (grnHistRes.status === 'fulfilled' && grnHistRes.value.data?.success) {
      // API shape: { data: { history: [...] } } (older shape: { data: [...] } or { history: [...] })
      const payload = grnHistRes.value.data;
      const historyList = Array.isArray(payload.data)
        ? payload.data
        : payload.data?.history || payload.history || [];
      if (Array.isArray(historyList) && historyList.length > 0) {
        latestGrn = historyList[0];
      } else if (grnHistRes.value.data.latestRecord) {
        latestGrn = grnHistRes.value.data.latestRecord;
      }
    }

    // Barcode strictly encodes actual Item Code (Part Number)
    const partNumber = String(item.code || '').trim();
    const hasGrn = Boolean(latestGrn);
    const grnDateFormatted = hasGrn ? formatGrnDate(latestGrn.date) : formatGrnDate(item.lastGrnDate || '');
    const grnNumberVal = hasGrn ? String(latestGrn.grnNumber || '') : 'N/A';

    const supplierCodeVal = String(
      (hasGrn && latestGrn.supplierCode) || item.supplierCode || item.suppCode || ''
    ).trim();
    const sellingPriceVal = Number(item.sellingPrice ?? item.finalSellingPrice ?? 0);
    const hasPurchasePrice = hasGrn && latestGrn.purchasePrice !== undefined && latestGrn.purchasePrice !== null;
    const purchasePriceVal = hasPurchasePrice ? Number(latestGrn.purchasePrice) : null;
    const hasDiscount = hasGrn && latestGrn.discount !== undefined && latestGrn.discount !== null;
    const discountVal = hasDiscount ? Number(latestGrn.discount) : null;

    setSelectedItem({
      code: partNumber,
      description: item.description || '',
      barcode: partNumber,
      supplierCode: supplierCodeVal,
      grnDate: grnDateFormatted,
      grnNumber: grnNumberVal,
      hasGrn,
      discount: discountVal,
      purchasePrice: purchasePriceVal,
      sellingPrice: sellingPriceVal,
      location: item.location || item.rackBin || 'Main Store',
      // Pre-computed MOTHERLAND secret-coded strings (GRN Date & Part Number stay normal)
      secretSupplierCode: supplierCodeVal ? encodeSupplierCode(supplierCodeVal) : 'N/A',
      secretSellingPrice: encodeMotherlandNumber(sellingPriceVal),
      secretDiscount: hasDiscount ? encodeMotherlandNumber(discountVal) : 'N/A',
      secretPurchasePrice: hasPurchasePrice ? encodeMotherlandNumber(purchasePriceVal) : 'N/A',
    });
    setSearchCode(partNumber);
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
    setTimeout(async () => {
      try {
        if (typeof window.electronAPI?.print === 'function') {
          const res = await window.electronAPI.print({
            silent: false,
            printBackground: true,
            margins: { marginType: 'none' },
          });
          if (res && res.success === false) {
            setNotification({
              type: 'error',
              message: res.failureReason || 'Printer returned an error. Please check the label printer.',
            });
          }
        } else {
          window.print();
        }
      } catch (err) {
        setNotification({ type: 'error', message: err?.message || 'Failed to print labels.' });
      }
    }, 120);
  };

  const handleClear = () => {
    setSelectedItem(null);
    setSearchCode('');
    setCopies('1');
    setBarcodeType('CODE128');
    setSizePreset('40x30');
    setShowCode(true);
    setShowDescription(true);
    setShowGrnDate(true);
    setShowSupplierCode(true);
    setShowSellingPrice(true);
    setShowDiscount(true);
    setShowPurchasePrice(true);
    setPreviewGenerated(false);
    setNotification(null);
    setTimeout(() => codeInputRef.current?.focus(), 40);
  };

  const renderLabelCardContent = () =>
    renderStructuredLabel({
      description: selectedItem.description,
      barcodeValue: barcodeValidation.value,
      resolvedFormat: barcodeType,
      code: selectedItem.code,
      supplierSecret: selectedItem.secretSupplierCode,
      sellingSecret: selectedItem.secretSellingPrice,
      grnDate: selectedItem.grnDate,
      purchaseSecret: selectedItem.secretPurchasePrice,
      discountSecret: selectedItem.secretDiscount,
      widthMm: activeDimensions.width,
      heightMm: activeDimensions.height,
    });

  const isA4Print = labelMode === 'grn' || printPaper === 'a4';
  const grnGapMm = activeA4Grid.gapMm ?? 2;
  const grnSheetVars = activeA4Grid.widthMm
    ? {
        '--lbl-sheet-w': `${activeA4Grid.cols * activeA4Grid.widthMm + (activeA4Grid.cols - 1) * grnGapMm}mm`,
        '--lbl-sheet-gap': `${grnGapMm}mm`,
      }
    : {};
  // Single item on A4: as many label columns as fit in 200mm (5 for 4cm labels)
  const singleA4Cols = Math.max(1, Math.floor(200 / Math.max(1, activeDimensions.width)));

  return (
    <div className="lbl-window-wrapper">
      {/* Dynamic @page rule: A4 portrait for GRN mode and for A4 sheets, label size for the label roll */}
      <style>{`
        @media print {
          @page {
            size: ${
              isA4Print
                ? 'A4 portrait'
                : `${activeDimensions.width}mm ${activeDimensions.height}mm`
            };
            margin: ${isA4Print ? '5mm' : '0'};
          }
        }
      `}</style>

      {/* Title Bar */}
      <div className="lbl-window-titlebar no-print">
        <span className="lbl-titlebar-text">
          SOFAST POS — Create Label ({labelMode === 'grn' ? 'GRN → A4 Barcode Sheet' : 'Barcode Label Printing'})
        </span>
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

      {/* Mode Switcher */}
      <div className="lbl-mode-bar no-print">
        <button
          type="button"
          className={`lbl-mode-btn ${labelMode === 'single' ? 'active' : ''}`}
          onClick={() => {
            setLabelMode('single');
            setNotification(null);
          }}
        >
          Product Label (40mm × 30mm)
        </button>
        <button
          type="button"
          className={`lbl-mode-btn ${labelMode === 'grn' ? 'active' : ''}`}
          onClick={() => {
            setLabelMode('grn');
            setNotification(null);
          }}
        >
          GRN → A4 Barcode Sheet
        </button>
      </div>

      {/* GRN -> A4 Barcode Sheet Mode */}
      {labelMode === 'grn' && (
        <div className="lbl-main-content no-print" style={{ gridTemplateColumns: '1.1fr 0.9fr' }}>
          <div className="lbl-left-col">
            {notification && (
              <div className={`lbl-notification ${notification.type}`}>{notification.message}</div>
            )}

            {/* 1. GRN Selection Card */}
            <div className="lbl-card">
              <div className="lbl-card-title">
                <span>1. Select GRN Number</span>
                <span style={{ fontSize: '11px', fontWeight: 400 }}>
                  Generates A4 barcode sheet using Item Code
                </span>
              </div>
              <div className="lbl-card-body">
                <div className="lbl-grid-2">
                  <div className="lbl-field">
                    <label htmlFor="lbl-grn-search">Filter GRN / Supplier</label>
                    <input
                      id="lbl-grn-search"
                      type="text"
                      className="lbl-input"
                      placeholder="Search GRN No, Supplier, Invoice..."
                      value={grnSearchText}
                      onChange={(e) => setGrnSearchText(e.target.value)}
                    />
                  </div>
                  <div className="lbl-field">
                    <label htmlFor="lbl-grn-select">GRN Number</label>
                    <select
                      id="lbl-grn-select"
                      className="lbl-select"
                      value={selectedGrnId}
                      onChange={(e) => handleSelectGrn(e.target.value)}
                    >
                      <option value="">-- Select GRN Number --</option>
                      {filteredGrnOptions.map((g) => {
                        const idVal = g._id || g.grnNumber;
                        const num = g.grnNumber || g.no || '';
                        const sup = g.supplierName || g.supplier || '';
                        const dt = g.date ? new Date(g.date).toLocaleDateString('en-CA') : '';
                        return (
                          <option key={idVal} value={idVal}>
                            GRN #{num} {sup ? `— ${sup}` : ''} {dt ? `(${dt})` : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>

                {selectedGrnInfo && (
                  <div className="lbl-grid-3">
                    <div className="lbl-field">
                      <label>Selected GRN</label>
                      <input type="text" className="lbl-input" value={selectedGrnInfo.grnNumber} readOnly />
                    </div>
                    <div className="lbl-field">
                      <label>Supplier</label>
                      <input
                        type="text"
                        className="lbl-input"
                        value={`${selectedGrnInfo.supplierName}${selectedGrnInfo.supplierCode ? ` (${selectedGrnInfo.supplierCode})` : ''}`}
                        readOnly
                      />
                    </div>
                    <div className="lbl-field">
                      <label>GRN Date</label>
                      <input type="text" className="lbl-input" value={selectedGrnInfo.date || '-'} readOnly />
                    </div>
                  </div>
                )}

                <div className="lbl-grid-2">
                  <div className="lbl-field">
                    <label htmlFor="lbl-a4-grid">A4 Grid Layout</label>
                    <select
                      id="lbl-a4-grid"
                      className="lbl-select"
                      value={a4GridPreset}
                      onChange={(e) => setA4GridPreset(e.target.value)}
                    >
                      {A4_GRID_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="lbl-field">
                    <label htmlFor="lbl-grn-barcode-type">Barcode Type</label>
                    <select
                      id="lbl-grn-barcode-type"
                      className="lbl-select"
                      value={barcodeType}
                      onChange={(e) => setBarcodeType(e.target.value)}
                    >
                      <option value="CODE128">Code 128</option>
                      <option value="EAN13">EAN-13</option>
                    </select>
                  </div>
                </div>

                <div className="lbl-field">
                  <label>Display Options</label>
                  <div className="lbl-checkbox-row">
                    <label className="lbl-checkbox-label">
                      <input type="checkbox" checked={showDescription} onChange={(e) => setShowDescription(e.target.checked)} />
                      Description
                    </label>
                    <label className="lbl-checkbox-label">
                      <input type="checkbox" checked={showSupplierCode} onChange={(e) => setShowSupplierCode(e.target.checked)} />
                      Supplier Code (Secret)
                    </label>
                    <label className="lbl-checkbox-label">
                      <input type="checkbox" checked={showSellingPrice} onChange={(e) => setShowSellingPrice(e.target.checked)} />
                      Selling Price (Secret)
                    </label>
                    <label className="lbl-checkbox-label">
                      <input type="checkbox" checked={showDiscount} onChange={(e) => setShowDiscount(e.target.checked)} />
                      Discount (Secret)
                    </label>
                    <label className="lbl-checkbox-label">
                      <input type="checkbox" checked={showPurchasePrice} onChange={(e) => setShowPurchasePrice(e.target.checked)} />
                      Purchase Price (Secret)
                    </label>
                    <label className="lbl-checkbox-label">
                      <input type="checkbox" checked={showCode} onChange={(e) => setShowCode(e.target.checked)} />
                      Item Code
                    </label>
                  </div>
                </div>
              </div>
            </div>

            {/* 2. GRN Items Table */}
            <div className="lbl-card" style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <div className="lbl-card-title">
                <span>2. GRN Items ({grnItems.length})</span>
                <span style={{ fontSize: '11px', fontWeight: 400 }}>
                  Total Labels: {expandedGrnLabels.length}
                </span>
              </div>
              <div className="lbl-card-body" style={{ flex: 1, minHeight: 0 }}>
                <div style={{ maxHeight: '280px', overflow: 'auto', border: '1px solid #cbd5e1' }}>
                  <table className="lbl-table">
                    <thead>
                      <tr>
                        <th style={{ width: '32px', textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={grnItems.length > 0 && grnItems.every((i) => i.selected)}
                            onChange={(e) =>
                              setGrnItems((prev) => prev.map((it) => ({ ...it, selected: e.target.checked })))
                            }
                          />
                        </th>
                        <th>Item Code</th>
                        <th>Description</th>
                        <th style={{ textAlign: 'right' }}>GRN Qty</th>
                        <th style={{ textAlign: 'right', width: '90px' }}>Labels</th>
                        <th>Secret Codes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grnLoading ? (
                        <tr>
                          <td colSpan={6} style={{ textAlign: 'center', padding: '18px', color: '#64748b' }}>
                            Loading GRN items...
                          </td>
                        </tr>
                      ) : grnItems.length === 0 ? (
                        <tr>
                          <td colSpan={6} style={{ textAlign: 'center', padding: '18px', color: '#64748b' }}>
                            Select a GRN Number above to load items.
                          </td>
                        </tr>
                      ) : (
                        grnItems.map((it) => (
                          <tr key={it.rowKey}>
                            <td style={{ textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                checked={it.selected}
                                onChange={(e) =>
                                  setGrnItems((prev) =>
                                    prev.map((row) =>
                                      row.rowKey === it.rowKey ? { ...row, selected: e.target.checked } : row
                                    )
                                  )
                                }
                              />
                            </td>
                            <td style={{ fontWeight: 700, fontFamily: 'Consolas, monospace' }}>{it.code}</td>
                            <td>{it.description}</td>
                            <td style={{ textAlign: 'right' }}>{it.grnQty}</td>
                            <td style={{ textAlign: 'right' }}>
                              <input
                                type="number"
                                min="0"
                                max="500"
                                className="lbl-grn-qty-input"
                                value={it.labelCount}
                                onChange={(e) =>
                                  setGrnItems((prev) =>
                                    prev.map((row) =>
                                      row.rowKey === it.rowKey ? { ...row, labelCount: e.target.value } : row
                                    )
                                  )
                                }
                              />
                            </td>
                            <td style={{ fontFamily: 'Consolas, monospace', fontSize: '10.5px' }}>
                              {[it.secretSupplierCode, it.secretSellingPrice, it.secretDiscount, it.secretPurchasePrice].join(' / ')}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="lbl-actions-row">
                  <button
                    type="button"
                    className="lbl-btn lbl-btn-success"
                    disabled={expandedGrnLabels.length === 0}
                    onClick={handlePrintGrnA4}
                  >
                    Print A4 Barcode Sheet ({expandedGrnLabels.length} Labels)
                  </button>
                  <button type="button" className="lbl-btn" onClick={handleClearGrn}>
                    Clear
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: A4 Sheet Preview */}
          <div className="lbl-right-col">
            <div className="lbl-card" style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <div className="lbl-card-title">
                <span>3. A4 Barcode Sheet Preview</span>
                <span style={{ fontSize: '11px', fontWeight: 400 }}>
                  A4 Portrait | {activeA4Grid.cols} Columns | {expandedGrnLabels.length} Label(s)
                </span>
              </div>
              <div className="lbl-card-body" style={{ flex: 1, overflow: 'auto' }}>
                <div className="lbl-preview-stage" style={{ justifyContent: 'flex-start', overflowY: 'auto' }}>
                  {expandedGrnLabels.length > 0 ? (
                    <>
                      <div
                        className="lbl-a4-preview-page"
                        style={{
                          ...(activeA4Grid.gapMm !== undefined ? { gap: `${activeA4Grid.gapMm}mm` } : {}),
                          gridTemplateColumns: activeA4Grid.widthMm
                            ? `repeat(${activeA4Grid.cols}, ${activeA4Grid.widthMm}mm)`
                            : `repeat(${activeA4Grid.cols}, minmax(0, 1fr))`,
                          justifyContent: activeA4Grid.widthMm ? 'center' : 'stretch',
                        }}
                      >
                        {expandedGrnLabels.slice(0, 60).map((it, idx) => (
                          <div
                            key={`${it.rowKey}-${idx}`}
                            className="lbl-a4-label-cell"
                            style={
                              activeA4Grid.widthMm
                                ? { width: `${activeA4Grid.widthMm}mm`, height: `${activeA4Grid.heightMm}mm` }
                                : { minHeight: `${activeA4Grid.heightMm}mm` }
                            }
                          >
                            {renderGrnLabelContent(it)}
                          </div>
                        ))}
                      </div>
                      {expandedGrnLabels.length > 60 && (
                        <div style={{ fontSize: '11.5px', color: '#475569' }}>
                          Showing first 60 of <strong>{expandedGrnLabels.length}</strong> labels in preview. All{' '}
                          <strong>{expandedGrnLabels.length}</strong> will print on A4.
                        </div>
                      )}
                    </>
                  ) : (
                    <div style={{ textAlign: 'center', color: '#64748b', fontSize: '12.5px', marginTop: '40px' }}>
                      Select a GRN Number on the left to preview the A4 barcode sheet.
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* A4 Print Sheet for GRN Mode */}
      {labelMode === 'grn' && expandedGrnLabels.length > 0 && (
        <div
          className="lbl-a4-print-sheet"
          style={{
            ...grnSheetVars,
            gridTemplateColumns: activeA4Grid.widthMm
              ? `repeat(${activeA4Grid.cols}, ${activeA4Grid.widthMm}mm)`
              : `repeat(${activeA4Grid.cols}, minmax(0, 1fr))`,
            justifyContent: activeA4Grid.widthMm ? 'center' : 'stretch',
          }}
        >
          {expandedGrnLabels.map((it, idx) => (
            <div
              key={`${it.rowKey}-p-${idx}`}
              className="lbl-a4-print-cell"
              style={{
                width: activeA4Grid.widthMm ? `${activeA4Grid.widthMm}mm` : undefined,
                height: `${activeA4Grid.heightMm}mm`,
              }}
            >
              {renderGrnLabelContent(it)}
            </div>
          ))}
        </div>
      )}

      {/* Single Item Mode (Existing Thermal Label Form) */}
      {labelMode === 'single' && (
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

              <div className="lbl-grid-2">
                <div className="lbl-field">
                  <label>Latest GRN Date</label>
                  <input
                    type="text"
                    className="lbl-input"
                    value={selectedItem ? selectedItem.grnDate : ''}
                    readOnly
                    placeholder="N/A if no GRN history"
                  />
                </div>
                <div className="lbl-field">
                  <label>Latest GRN No</label>
                  <input
                    type="text"
                    className="lbl-input"
                    value={selectedItem ? selectedItem.grnNumber : ''}
                    readOnly
                    placeholder="N/A if no GRN history"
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

                <div className="lbl-field">
                  <label htmlFor="lbl-print-paper">Print On</label>
                  <select
                    id="lbl-print-paper"
                    className="lbl-select"
                    value={printPaper}
                    onChange={(e) => setPrintPaper(e.target.value)}
                  >
                    <option value="a4">
                      A4 Sheet ({singleA4Cols * Math.max(1, Math.floor(287 / Math.max(1, activeDimensions.height)))} labels/page)
                    </option>
                    <option value="roll">Label Printer Roll (one label per page)</option>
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
                      checked={showGrnDate}
                      onChange={(e) => setShowGrnDate(e.target.checked)}
                    />
                    GRN Date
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
      )}

      {/* Dedicated Print Sheet: Exact Number of Copies (Single Item Mode) */}
      {labelMode === 'single' && selectedItem && barcodeValidation.valid && printPaper === 'a4' && (
        <div
          className="lbl-a4-print-sheet"
          style={{
            '--lbl-sheet-w': `${singleA4Cols * activeDimensions.width}mm`,
            '--lbl-sheet-gap': '0mm',
            gridTemplateColumns: `repeat(${singleA4Cols}, ${activeDimensions.width}mm)`,
            justifyContent: 'center',
          }}
        >
          {Array.from({ length: parsedCopies }).map((_, idx) => (
            <div
              key={idx}
              className="lbl-a4-print-cell"
              style={{ width: `${activeDimensions.width}mm`, height: `${activeDimensions.height}mm` }}
            >
              {renderLabelCardContent()}
            </div>
          ))}
        </div>
      )}

      {labelMode === 'single' && selectedItem && barcodeValidation.valid && printPaper !== 'a4' && (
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

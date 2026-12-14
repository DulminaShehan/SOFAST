const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/**
 * Resolve the primary location name for an Item document.
 */
export const getPrimaryLocation = (item) => {
  const loc = String(item?.location || item?.rackBin || '').trim();
  return loc || 'Main Store';
};

/**
 * Compute reconciled location-wise stock breakdown for an Item document.
 * Guarantees that the sum of location quantities ALWAYS equals total item stock.
 * Never destroys or resets existing stock data when locationStocks is absent.
 *
 * @param {Object} item - Mongoose Item doc or lean object
 * @returns {{ locations: Array<{location: string, quantity: number}>, totalStock: number }}
 */
export const getItemLocationStocks = (item) => {
  const totalStock = Math.max(
    0,
    round2(
      item?.quantity !== undefined && item?.quantity !== null
        ? Number(item.quantity)
        : Number(item?.stockInHand || 0)
    )
  );
  const primaryLoc = getPrimaryLocation(item);

  const rawList = Array.isArray(item?.locationStocks) ? item.locationStocks : [];
  if (rawList.length === 0) {
    return {
      locations: [{ location: primaryLoc, quantity: totalStock }],
      totalStock,
    };
  }

  // Merge any duplicate location keys (case-insensitive) preserving display casing
  const map = new Map();
  for (const entry of rawList) {
    const locName = String(entry?.location || '').trim();
    if (!locName) continue;
    const key = locName.toUpperCase();
    const qty = Math.max(0, round2(Number(entry?.quantity || 0)));
    if (map.has(key)) {
      map.get(key).quantity = round2(map.get(key).quantity + qty);
    } else {
      map.set(key, { location: locName, quantity: qty });
    }
  }

  let locations = Array.from(map.values());
  if (locations.length === 0) {
    locations = [{ location: primaryLoc, quantity: totalStock }];
  }

  // Reconcile if totalStock drifted via legacy direct updates
  const sumLocs = round2(locations.reduce((s, l) => s + l.quantity, 0));
  const diff = round2(totalStock - sumLocs);

  if (Math.abs(diff) > 0.0001) {
    const primaryKey = primaryLoc.toUpperCase();
    let target = locations.find((l) => l.location.toUpperCase() === primaryKey);
    if (!target) {
      target = { location: primaryLoc, quantity: 0 };
      locations.unshift(target);
    }
    if (diff > 0) {
      target.quantity = round2(target.quantity + diff);
    } else {
      // Deduct from primary first, then spill over to others if needed
      let remainingDeduct = Math.abs(diff);
      const takePrimary = Math.min(target.quantity, remainingDeduct);
      target.quantity = round2(target.quantity - takePrimary);
      remainingDeduct = round2(remainingDeduct - takePrimary);

      for (const loc of locations) {
        if (remainingDeduct <= 0) break;
        const take = Math.min(loc.quantity, remainingDeduct);
        loc.quantity = round2(loc.quantity - take);
        remainingDeduct = round2(remainingDeduct - take);
      }
    }
  }

  // Filter out 0-qty secondary entries unless all are 0 (keep at least primary)
  const nonZero = locations.filter((l) => l.quantity > 0);
  if (nonZero.length > 0) {
    locations = nonZero;
  } else {
    locations = [{ location: primaryLoc, quantity: 0 }];
  }

  return { locations, totalStock };
};

/**
 * Apply a stock delta (+ or -) to a specific location on an Item document.
 * Keeps `locationStocks`, `quantity`, and `stockInHand` in exact sync.
 */
export const applyLocationStockDelta = (itemDoc, locationName, delta) => {
  const { locations } = getItemLocationStocks(itemDoc);
  const targetLocName = String(locationName || getPrimaryLocation(itemDoc)).trim() || 'Main Store';
  const targetKey = targetLocName.toUpperCase();

  let entry = locations.find((l) => l.location.toUpperCase() === targetKey);
  if (!entry) {
    entry = { location: targetLocName, quantity: 0 };
    locations.push(entry);
  }

  entry.quantity = Math.max(0, round2(entry.quantity + Number(delta || 0)));

  const cleaned = locations.filter((l) => l.quantity > 0);
  const finalTotal = round2(cleaned.reduce((s, l) => s + l.quantity, 0));

  itemDoc.locationStocks = cleaned.length > 0 ? cleaned : [{ location: getPrimaryLocation(itemDoc), quantity: 0 }];
  itemDoc.quantity = finalTotal;
  itemDoc.stockInHand = finalTotal;
  return itemDoc;
};

/**
 * Transfer quantity from source location to destination location on an Item document.
 * Overall stock remains strictly unchanged.
 */
export const transferItemLocationStock = (itemDoc, fromLocation, toLocation, transferQty) => {
  const qty = round2(Number(transferQty || 0));
  if (qty <= 0) {
    throw new Error('Transfer quantity must be greater than zero');
  }

  const fromName = String(fromLocation || '').trim();
  const toName = String(toLocation || '').trim();
  if (!fromName || !toName) {
    throw new Error('Both From Location and To Location are required');
  }
  if (fromName.toUpperCase() === toName.toUpperCase()) {
    throw new Error('From Location and To Location cannot be the same');
  }

  const { locations, totalStock } = getItemLocationStocks(itemDoc);
  const fromEntry = locations.find((l) => l.location.toUpperCase() === fromName.toUpperCase());
  const availableSource = fromEntry ? fromEntry.quantity : 0;

  if (availableSource < qty) {
    throw new Error(
      `Insufficient stock at location '${fromName}' for item '${itemDoc.code}'. Available: ${availableSource}, Requested: ${qty}`
    );
  }

  const toEntryBefore = locations.find((l) => l.location.toUpperCase() === toName.toUpperCase());
  const availableDestBefore = toEntryBefore ? toEntryBefore.quantity : 0;

  // Deduct from source
  fromEntry.quantity = round2(fromEntry.quantity - qty);

  // Add to destination
  if (toEntryBefore) {
    toEntryBefore.quantity = round2(toEntryBefore.quantity + qty);
  } else {
    locations.push({ location: toName, quantity: qty });
  }

  const sourceAfter = fromEntry.quantity;
  const destAfter = round2(availableDestBefore + qty);

  const cleaned = locations.filter((l) => l.quantity > 0);
  const newTotal = round2(cleaned.reduce((s, l) => s + l.quantity, 0));

  if (Math.abs(newTotal - totalStock) > 0.001) {
    throw new Error(`Stock invariant violation during transfer: before=${totalStock}, after=${newTotal}`);
  }

  itemDoc.locationStocks = cleaned;
  itemDoc.quantity = totalStock;
  itemDoc.stockInHand = totalStock;

  return {
    availableSourceBefore: availableSource,
    sourceAfter,
    availableDestBefore,
    destAfter,
    totalStock,
  };
};

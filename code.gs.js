// ============================================================
// KALA RESIDENCY v4 — SOCIETY DIGITAL MANAGEMENT SYSTEM
// Google Apps Script Backend — Complete & Tested
// ============================================================

var CONFIG = {
  SHEET_PAYMENTS    : 'KalaResidencyPayments',
  SHEET_INCOME      : 'Income',
  SHEET_EXPENSES    : 'Expenses',
  SHEET_MAINTENANCE : 'Maintenance',
  SHEET_PENDING     : 'PendingCharges',
  DRIVE_ROOT        : 'Kala_UPI',
  MAINTENANCE_RATE  : 500
};

var FS = {
  SHEET_CODES    : 'FinanceAccessCodes',
  SHEET_REQUESTS : 'FinanceRequests',
  SHEET_SESSIONS : 'FinanceSessions',
  SHEET_DOWNLOADS: 'FinanceDownloads'
};

var ALL_FLATS = [
  'Flat 1','Flat 2','Flat 3','Flat 4','Flat 5','Flat 6','Flat 7',
  'Flat 8','Flat 9','Flat 10','Flat 11','Flat 12','Flat 13','Flat 14',
  'Flat 15','Flat 16','Flat 17','Flat 18','Flat 19','Flat 20','Flat 21'
];

var FLAT_NAMES_MAP = {
  'Flat 1':'BAGUL',   'Flat 2':'GAYDHANI', 'Flat 3':'GAIKWAD',   'Flat 4':'MEHENDALE',
  'Flat 5':'GAIKWAD', 'Flat 6':'DABHADE',  'Flat 7':'KHANDGUNE', 'Flat 8':'S SHARMA',
  'Flat 9':'BANCHHODE','Flat 10':'KARCHE',  'Flat 11':'SAPKAL',   'Flat 12':'DUGDHE',
  'Flat 13':'ZOPE',   'Flat 14':'WAGHMARE','Flat 15':'JOGI',     'Flat 16':'BHAVSAR',
  'Flat 17':'B PATIL','Flat 18':'V PATIL', 'Flat 19':'KAPOORE',  'Flat 20':'SHARMA',
  'Flat 21':'KHANDARE'
};

// ============================================================
// MAINTENANCE FUNCTIONS
// Sheet columns: Month | Year | Flat | Name | Status | PaymentMode | Remark | LastUpdated
// ============================================================

var MONTHS_SHORT_LIST = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
var MONTHS_FULL_LIST  = ['January','February','March','April','May','June','July','August','September','October','November','December'];

// Safe string formatter for Google Sheets cells (never returns a raw Date object to google.script.run)
function fmtCellDate_(v, tz, fmt) {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, tz || Session.getScriptTimeZone(), fmt || 'dd/MM/yyyy HH:mm:ss');
  }
  return v.toString().trim();
}

// Flexible date parser that handles Date objects, ISO YYYY-MM-DD, and dd/MM/yyyy [HH:mm:ss]
function parseFlexDate_(raw) {
  if (!raw) return null;
  if (raw instanceof Date && !isNaN(raw.getTime())) return raw;
  var s = raw.toString().trim();
  if (!s) return null;
  var dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (dmy) {
    return new Date(parseInt(dmy[3],10), parseInt(dmy[2],10)-1, parseInt(dmy[1],10),
                    parseInt(dmy[4]||'0',10), parseInt(dmy[5]||'0',10), parseInt(dmy[6]||'0',10));
  }
  var parsed = new Date(s);
  return isNaN(parsed.getTime()) ? null : parsed;
}

// Normalizes month values so "07" (string) and 7 (number, after Sheets
// auto-converts text-that-looks-numeric) always compare equal.
function normMonth(v) {
  var n = parseInt(v, 10);
  if (isNaN(n)) return (v || '').toString().trim();
  return (n < 10 ? '0' : '') + n;
}

function getMaintSheet() {
  var sheet = getOrCreateSheet(CONFIG.SHEET_MAINTENANCE);
  ensureHeaders(sheet, ['Month','Year','Flat','Name','Status','PaymentMode','Remark','LastUpdated']);
  return sheet;
}

// ============================================================
// PROFILE-AWARE NAME RESOLUTION
// ============================================================
function getFlatProfilesMap() {
  var map = {};
  try {
    var res = getFlatProfiles();
    if (res.status === 'success') {
      res.data.forEach(function(p) { map[p.flat] = p; });
    }
  } catch(e) { /* fall back to static names below */ }
  return map;
}

function resolveFlatDisplayName(flat, profilesMap) {
  var p = profilesMap ? profilesMap[flat] : null;
  if (p) {
    if (p.tenantPresent && p.tenantName) return p.tenantName;
    if (p.ownerName) return p.ownerName;
  }
  return FLAT_NAMES_MAP[flat] || '';
}

function resolveFlatOwnerName_(flat, profilesMap) {
  var p = profilesMap ? profilesMap[flat] : null;
  if (p && p.ownerName) return p.ownerName;
  return FLAT_NAMES_MAP[flat] || '';
}

// Parses month strings like "Oct 2026 + Nov 2026" or "10/2026" into [{mStr, yStr}]
function parseMonthsFromLabel_(label, fallbackMonth, fallbackYear) {
  var out = [];
  var seen = {};
  var str = (label || '').toString();
  var parts = str.split(/\s*\+\s*|,\s*/);
  parts.forEach(function(part) {
    var p = part.trim();
    if (!p) return;
    var yrMatch = p.match(/(20\d{2})/);
    var yStr = yrMatch ? yrMatch[1] : (fallbackYear ? fallbackYear.toString().trim() : String(new Date().getFullYear()));
    var mNum = -1;
    for (var i = 0; i < 12; i++) {
      if (p.toLowerCase().indexOf(MONTHS_FULL_LIST[i].toLowerCase()) !== -1 ||
          new RegExp('\\b' + MONTHS_SHORT_LIST[i] + '\\b', 'i').test(p)) {
        mNum = i + 1;
        break;
      }
    }
    if (mNum === -1) {
      var numMatch = p.match(/^(\d{1,2})\s*\/\s*(20\d{2})$/);
      if (numMatch) { mNum = parseInt(numMatch[1], 10); yStr = numMatch[2]; }
    }
    if (mNum >= 1 && mNum <= 12) {
      var mStr = normMonth(mNum);
      var key = mStr + '/' + yStr;
      if (!seen[key]) { seen[key] = true; out.push({ mStr: mStr, yStr: yStr }); }
    }
  });
  if (!out.length && fallbackMonth && fallbackYear) {
    out.push({ mStr: normMonth(fallbackMonth), yStr: fallbackYear.toString().trim() });
  }
  return out;
}

// Reads pending/generated QR rows from KalaResidencyPayments
function getGeneratedQrPayments_() {
  var sheet = getOrCreateSheet(CONFIG.SHEET_PAYMENTS);
  ensureHeaders(sheet, ['Timestamp','Flat/Shop','Name','Month(s)','Amount','Purpose','Payment ID','Status','Date','Time']);
  var list = [];
  if (sheet.getLastRow() <= 1) return list;
  var tz = Session.getScriptTimeZone();
  var cols = Math.max(10, sheet.getLastColumn());
  var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, cols).getValues();
  for (var i = 0; i < vals.length; i++) {
    var r = vals[i];
    if (!r[1] && !r[6]) continue;
    var st = (r[7] || '').toString().trim().toLowerCase();
    if (st !== 'generated') continue;
    list.push({
      rowIndex   : i + 2,
      timestamp  : fmtCellDate_(r[0], tz, 'dd/MM/yyyy HH:mm'),
      flat       : (r[1] || '').toString().trim(),
      name       : (r[2] || '').toString().trim(),
      monthLabel : fmtCellDate_(r[3], tz, 'MMM yyyy'),
      amount     : parseFloat(r[4] || 0) || 0,
      purpose    : (r[5] || 'Maintenance').toString().trim(),
      paymentId  : (r[6] || '').toString().trim(),
      status     : st,
      date       : fmtCellDate_(r[8], tz, 'dd/MM/yyyy'),
      time       : fmtCellDate_(r[9], tz, 'HH:mm:ss'),
      year       : cols >= 11 ? (r[10] || '').toString().trim() : '',
      monthsCsv  : cols >= 12 ? (r[11] || '').toString().trim() : '',
      pendingIds : cols >= 13 ? (r[12] || '').toString().trim() : ''
    });
  }
  list.reverse(); // newest first
  return list;
}

function getPendingQrPayments() {
  try {
    return { status: 'success', data: getGeneratedQrPayments_() };
  } catch(e) {
    Logger.log('getPendingQrPayments: ' + e);
    return { status: 'error', data: [], message: e.toString() };
  }
}

// Checks whether an existing PendingCharges row already represents a specific month/year maintenance charge
function pendingRowMatchesMonth_(r, mStr, yStr) {
  var ct = (r.chargeType || '').toLowerCase();
  var desc = (r.description || '').toLowerCase();
  var combined = ct + ' ' + desc;
  if (combined.indexOf('[auto-maint ' + mStr + '/' + yStr + ']') !== -1) return true;
  if (ct.indexOf('maintenance') === -1 && desc.indexOf('maintenance') === -1) return false;
  var mIdx = parseInt(mStr, 10) - 1;
  var fullM = MONTHS_FULL_LIST[mIdx].toLowerCase();
  var shortM = MONTHS_SHORT_LIST[mIdx].toLowerCase();
  var hasMonth = combined.indexOf(fullM) !== -1 || new RegExp('\\b' + shortM + '\\b', 'i').test(combined);
  if (!hasMonth) return false;
  // If description explicitly names a different 4-digit year, require year match; otherwise match
  var yMatches = combined.match(/20\d{2}/g);
  if (yMatches && yMatches.length > 0) {
    return yMatches.indexOf(yStr) !== -1;
  }
  return true;
}

// Safely syncs past unpaid Maintenance months (< curMonth/curYear) into PendingCharges without creating duplicates
function syncPastPendingCharges_(allMaintRows, curMStr, curYStr, now) {
  try {
    var pcSheet = getPendingChargesSheet();
    var pcRows = readPendingChargeRows_();
    var curDate = new Date(parseInt(curYStr, 10), parseInt(curMStr, 10) - 1, 1);

    // 1. Collect all past unpaid months per flat
    var pastUnpaidByFlat = {};
    var paidByFlat = {};
    allMaintRows.forEach(function(row) {
      var flat = (row[2] || '').toString().trim();
      if (!flat) return;
      var status = (row[4] || '').toString().trim();
      var rM = normMonth(row[0]);
      var rY = (row[1] || '').toString().trim();
      var rDate = new Date(parseInt(rY, 10), parseInt(rM, 10) - 1, 1);
      if (isNaN(rDate.getTime())) return;
      if (status === 'Paid') {
        paidByFlat[flat + '|' + rM + '/' + rY] = true;
        return;
      }
      if (rDate < curDate) {
        if (!pastUnpaidByFlat[flat]) pastUnpaidByFlat[flat] = {};
        pastUnpaidByFlat[flat][rM + '/' + rY] = { mStr: rM, yStr: rY };
      }
    });

    // 2. Append missing past-month charges to PendingCharges (strictly deduplicated)
    var baseTs = new Date().getTime();
    var seq = 0;
    Object.keys(pastUnpaidByFlat).forEach(function(flat) {
      var monthsMap = pastUnpaidByFlat[flat];
      var flatPcRows = pcRows.filter(function(r) { return r.flatNumber === flat; });
      Object.keys(monthsMap).forEach(function(key) {
        if (paidByFlat[flat + '|' + key]) return;
        var item = monthsMap[key];
        var alreadyExists = flatPcRows.some(function(r) {
          return pendingRowMatchesMonth_(r, item.mStr, item.yStr);
        });
        if (!alreadyExists) {
          seq++;
          var id = 'PC-' + (baseTs + seq);
          var mFull = MONTHS_FULL_LIST[parseInt(item.mStr, 10) - 1];
          var desc = mFull + ' ' + item.yStr + ' Maintenance Pending [AUTO-MAINT ' + item.mStr + '/' + item.yStr + ']';
          pcSheet.appendRow([
            id, flat, flat, 'Previous Maintenance', desc,
            CONFIG.MAINTENANCE_RATE, now, 'No', '', 'No', '', 'active'
          ]);
          flatPcRows.push({
            flatNumber: flat, chargeType: 'Previous Maintenance',
            description: desc, amount: CONFIG.MAINTENANCE_RATE, adminCleared: false
          });
        }
      });
    });

    // 3. Auto-clear any uncleared AUTO-MAINT PendingCharges rows whose month was marked Paid
    pcRows.forEach(function(r) {
      if (r.adminCleared) return;
      var tag = (r.description || '').match(/\[AUTO-MAINT\s+(\d{2})\/(20\d{2})\]/i);
      if (tag) {
        var k = r.flatNumber + '|' + tag[1] + '/' + tag[2];
        if (paidByFlat[k]) {
          pcSheet.getRange(r.rowIndex, 10, 1, 3).setValues([['Yes', now, 'cleared_by_maint']]);
        }
      }
    });
  } catch(e) {
    Logger.log('syncPastPendingCharges_: ' + e);
  }
}

function getMaintenanceData(month, year, syncPendingFlag) {
  try {
    var sheet   = getMaintSheet();
    var mStr    = normMonth(month);
    var yStr    = year.toString().trim();
    var tz      = Session.getScriptTimeZone();
    var now     = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm');
    var nowFull = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    var existing = {};
    var profilesMap = getFlatProfilesMap();

    var allRows = [];
    if (sheet.getLastRow() > 1) {
      allRows = sheet.getRange(2, 1, sheet.getLastRow()-1, 8).getValues();
      allRows.forEach(function(row) {
        if (normMonth(row[0])===mStr && row[1].toString().trim()===yStr) {
          var fk = (row[2] || '').toString().trim();
          var st = (row[4] || 'Pending').toString().trim();
          // Prefer Paid > QR Generated > Pending if duplicate rows exist
          if (!existing[fk] || (st === 'Paid' && existing[fk].status !== 'Paid') ||
              (st === 'QR Generated' && existing[fk].status === 'Pending')) {
            existing[fk] = {
              flat: fk,
              name: (row[3] || '').toString().trim(),
              status: st,
              paymentMode: (row[5] || '').toString().trim(),
              remark: (row[6] || '').toString().trim(),
              lastUpdated: fmtCellDate_(row[7], tz, 'dd/MM/yyyy HH:mm:ss')
            };
          }
        }
      });
    }

    // Insert missing flats as Pending for current month
    ALL_FLATS.forEach(function(flat) {
      if (!existing[flat]) {
        var dispName = resolveFlatDisplayName(flat, profilesMap);
        sheet.appendRow([mStr, yStr, flat, dispName, 'Pending', '', '', now]);
        existing[flat] = { flat:flat, name:dispName, status:'Pending', paymentMode:'', remark:'', lastUpdated:now };
        allRows.push([mStr, yStr, flat, dispName, 'Pending', '', '', now]);
      }
    });

    // Optional / automatic sync of past unpaid months into PendingCharges (non-duplicate)
    if (syncPendingFlag !== false) {
      syncPastPendingCharges_(allRows, mStr, yStr, nowFull);
    }

    // Read PendingCharges (active = !adminCleared) and generated QR payments
    var activePcRows = readPendingChargeRows_().filter(function(r) { return !r.adminCleared; });
    var qrPendingList = getGeneratedQrPayments_();

    // Calculate pending months per flat (deduplicated) from ALL historical Maintenance rows up to selected month
    var curDate = new Date(parseInt(yStr, 10), parseInt(mStr, 10) - 1, 1);
    var pendingMonthsMap = {}; // flat -> { 'MM/YYYY': true }
    var paidMonthsMap = {};
    allRows.forEach(function(row) {
      var flat   = (row[2] || '').toString().trim();
      var status = (row[4] || '').toString().trim();
      var rowM   = normMonth(row[0]);
      var rowY   = (row[1] || '').toString().trim();
      if (!flat) return;
      if (status === 'Paid') {
        paidMonthsMap[flat + '|' + rowM + '/' + rowY] = true;
        return;
      }
      var rowDate = new Date(parseInt(rowY, 10), parseInt(rowM, 10) - 1, 1);
      if (!isNaN(rowDate.getTime()) && rowDate <= curDate) {
        if (!pendingMonthsMap[flat]) pendingMonthsMap[flat] = {};
        pendingMonthsMap[flat][rowM + '/' + rowY] = true;
      }
    });

    var result = ALL_FLATS.map(function(flat) {
      var prof = profilesMap[flat] || null;
      var ownerDisp = resolveFlatOwnerName_(flat, profilesMap);
      var d = existing[flat] || { flat:flat, name:ownerDisp, status:'Pending', paymentMode:'', remark:'', lastUpdated:now };
      if (!d.name) d.name = ownerDisp;
      d.ownerName = ownerDisp;
      d.ownerMobile = prof ? (prof.ownerMobile || '') : '';
      d.tenantPresent = prof ? !!prof.tenantPresent : false;
      d.tenantName = prof ? (prof.tenantName || '') : '';
      d.tenantMobile = prof ? (prof.tenantMobile || '') : '';

      // Check if this flat has a pending generated QR payment
      var flatQr = null;
      for (var q = 0; q < qrPendingList.length; q++) {
        if (qrPendingList[q].flat === flat) {
          var qMonths = parseMonthsFromLabel_(qrPendingList[q].monthLabel, qrPendingList[q].monthsCsv, qrPendingList[q].year);
          var matchesThisMonth = qMonths.some(function(qm) { return qm.mStr === mStr && qm.yStr === yStr; });
          if (matchesThisMonth || !flatQr) { flatQr = qrPendingList[q]; if (matchesThisMonth) break; }
        }
      }
      if (d.status !== 'Paid' && flatQr) {
        var fMonths = parseMonthsFromLabel_(flatQr.monthLabel, flatQr.monthsCsv, flatQr.year);
        if (fMonths.some(function(qm) { return qm.mStr === mStr && qm.yStr === yStr; })) {
          d.status = 'QR Generated';
          d.qrPaymentId = flatQr.paymentId;
          d.qrAmount = flatQr.amount;
          d.qrDate = flatQr.date;
          d.qrMonthLabel = flatQr.monthLabel;
        }
      }

      // Build ordered pending months list (excluding any month marked Paid elsewhere)
      var pmKeys = Object.keys(pendingMonthsMap[flat] || {}).filter(function(k) {
        return !paidMonthsMap[flat + '|' + k];
      });
      if (d.status !== 'Paid' && pmKeys.indexOf(mStr + '/' + yStr) === -1) {
        pmKeys.push(mStr + '/' + yStr);
      }
      pmKeys.sort(function(a, b) {
        var pa = a.split('/'), pb = b.split('/');
        return (parseInt(pa[1],10)*100 + parseInt(pa[0],10)) - (parseInt(pb[1],10)*100 + parseInt(pb[0],10));
      });

      // Build clean breakdown items: [unpaid maintenance months] + [non-overlapping extra PendingCharges]
      var breakdown = [];
      pmKeys.forEach(function(k) {
        var pts = k.split('/');
        var mIdx = parseInt(pts[0], 10) - 1;
        var lbl = MONTHS_SHORT_LIST[mIdx] + (pts[1] !== yStr ? (" '" + pts[1].slice(-2)) : '');
        breakdown.push({ label: lbl, amount: CONFIG.MAINTENANCE_RATE, kind: 'maint' });
      });

      var flatExtras = activePcRows.filter(function(r) { return r.flatNumber === flat; });
      var seenExtraKeys = {};
      flatExtras.forEach(function(r) {
        // Skip if this PendingCharge row corresponds to a month already listed in pmKeys or already Paid
        var coveredByMaint = pmKeys.some(function(k) {
          var pts = k.split('/');
          return pendingRowMatchesMonth_(r, pts[0], pts[1]);
        });
        if (coveredByMaint) return;
        // Also deduplicate identical uncleared chargeType+amount
        var eKey = (r.chargeType || '').toLowerCase().trim() + '|' + (r.description || '').toLowerCase().trim() + '|' + r.amount;
        if (seenExtraKeys[eKey]) return;
        seenExtraKeys[eKey] = true;
        var shortTitle = (r.chargeType || r.description || 'Extra Charge').trim();
        if (shortTitle.length > 26) shortTitle = shortTitle.substring(0, 24) + '..';
        breakdown.push({ label: shortTitle, amount: r.amount, kind: 'extra', id: r.id });
      });

      var totalDue = breakdown.reduce(function(s, it) { return s + parseFloat(it.amount || 0); }, 0);
      var autoRemark = '';
      if (d.status === 'Paid') {
        if (d.remark && d.remark !== 'Recorded via Income tab') {
          autoRemark = d.remark;
        } else {
          autoRemark = 'Paid via ' + (d.paymentMode || 'UPI') + ' (₹' + CONFIG.MAINTENANCE_RATE + ') — All Clear';
        }
      } else if (breakdown.length > 0) {
        autoRemark = breakdown.map(function(it) {
          return it.label + ' ₹' + parseFloat(it.amount).toLocaleString('en-IN');
        }).join(' + ') + ' = TOTAL ₹' + totalDue.toLocaleString('en-IN');
      } else {
        autoRemark = d.remark || 'Pending';
      }

      d.pendingMonthsCount = pmKeys.length;
      d.pendingMonthsList  = pmKeys;
      d.pendingBreakdown   = breakdown;
      d.pendingAmount      = totalDue;
      d.autoRemark         = autoRemark;
      return d;
    });

    return { status:'success', data:result, qrPending:qrPendingList };
  } catch(e) {
    Logger.log('getMaintenanceData: ' + e);
    return { status:'error', message:e.toString(), data:[], qrPending:[] };
  }
}

// ============================================================
// ONE-TIME CLEANUP — Run manually from Apps Script editor once
// to remove duplicate Pending rows created by the leading-zero
// month bug (e.g. two rows for "Flat 3 / 07 / 2026").
// Keeps the "Paid" row if one exists among the duplicates,
// otherwise keeps the most recently updated row.
// ============================================================
function cleanupDuplicateMaintenanceRows() {
  var sheet = getMaintSheet();
  if (sheet.getLastRow() <= 1) return 'No data to clean.';

  var vals = sheet.getRange(2, 1, sheet.getLastRow()-1, 8).getValues();
  var bestByKey = {}; // key -> {rowIndex, status, lastUpdated}
  var rowsToDelete = [];

  vals.forEach(function(row, idx) {
    var key = normMonth(row[0]) + '|' + row[1].toString().trim() + '|' + row[2].toString().trim();
    var status = (row[4] || '').toString().trim();
    var lastUpdated = (row[7] || '').toString().trim();

    if (!bestByKey[key]) {
      bestByKey[key] = { rowIndex: idx, status: status, lastUpdated: lastUpdated };
    } else {
      var current = bestByKey[key];
      var shouldReplace = false;
      // Prefer Paid over Pending; if same status, prefer more recent lastUpdated
      if (status === 'Paid' && current.status !== 'Paid') {
        shouldReplace = true;
      } else if (status === current.status && lastUpdated > current.lastUpdated) {
        shouldReplace = true;
      }
      if (shouldReplace) {
        rowsToDelete.push(current.rowIndex);
        bestByKey[key] = { rowIndex: idx, status: status, lastUpdated: lastUpdated };
      } else {
        rowsToDelete.push(idx);
      }
    }
  });

  // Delete from bottom to top so row indices stay valid
  rowsToDelete.sort(function(a, b) { return b - a; });
  rowsToDelete.forEach(function(idx) {
    sheet.deleteRow(idx + 2); // +2 because data starts at row 2
  });

  var msg = 'Cleanup done. Removed ' + rowsToDelete.length + ' duplicate row(s). ' +
            (sheet.getLastRow() - 1) + ' rows remain.';
  Logger.log(msg);
  return msg;
}

// Finds an existing Maintenance row for flat+month+year and updates it,
// or creates a new row if one doesn't exist yet (e.g. the Maintenance tab
// was never opened for that month). Shared by the Maintenance tab's
// "Mark Paid" action and the Income tab's maintenance entry flow.
function markOrCreateMaintenanceRow(flat, mStr, yStr, status, paymentMode, remark, now) {
  var sheet = getMaintSheet();
  var found = false;

  if (sheet.getLastRow() > 1) {
    var vals = sheet.getRange(2, 1, sheet.getLastRow()-1, 8).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (normMonth(vals[i][0])===mStr &&
          vals[i][1].toString().trim()===yStr &&
          vals[i][2].toString().trim()===flat) {
        var r = sheet.getRange(i+2, 1, 1, 8);
        sheet.getRange(i+2, 5).setValue(status);
        if (paymentMode) sheet.getRange(i+2, 6).setValue(paymentMode);
        if (remark)      sheet.getRange(i+2, 7).setValue(remark);
        sheet.getRange(i+2, 8).setValue(now);
        r.setBackground(status==='Paid' ? '#d1fae5' : '#fef9c3');
        found = true;
        break;
      }
    }
  }

  if (!found) {
    var dispName = resolveFlatDisplayName(flat, getFlatProfilesMap());
    sheet.appendRow([mStr, yStr, flat, dispName, status, paymentMode||'', remark||'', now]);
    var lastRow = sheet.getLastRow();
    sheet.getRange(lastRow, 1, 1, 8).setBackground(status==='Paid' ? '#d1fae5' : '#fef9c3');
  }
}

function updateMaintenanceStatus(flat, month, year, newStatus, paymentMode, remark) {
  try {
    var mStr = normMonth(month);
    var yStr = year.toString().trim();
    var tz   = Session.getScriptTimeZone();
    var now  = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');

    markOrCreateMaintenanceRow(flat, mStr, yStr, newStatus, paymentMode || (newStatus === 'Paid' ? 'UPI' : ''), remark || '', now);

    // Sync to Income sheet and clear matching AUTO-MAINT PendingCharges when marked Paid
    if (newStatus === 'Paid') {
      syncMaintToIncome(flat, mStr, yStr, now, paymentMode || 'Online');
      clearMatchingMonthPendingCharges_(flat, mStr, yStr, now);
    } else if (newStatus === 'Pending') {
      removeMaintFromIncome(flat, mStr, yStr);
    }

    return { status:'success' };
  } catch(e) {
    Logger.log('updateMaintenanceStatus: ' + e);
    return { status:'error', message:e.toString() };
  }
}

function clearMatchingMonthPendingCharges_(flat, mStr, yStr, now) {
  try {
    var pcSheet = getPendingChargesSheet();
    var rows = readPendingChargeRows_();
    rows.forEach(function(r) {
      if (r.flatNumber === flat && !r.adminCleared && pendingRowMatchesMonth_(r, mStr, yStr)) {
        pcSheet.getRange(r.rowIndex, 10, 1, 3).setValues([['Yes', now, 'cleared_by_maint']]);
      }
    });
  } catch(e) { Logger.log('clearMatchingMonthPendingCharges_: ' + e); }
}

function getOpeningBalance(month, year) {
  try {
    var incSheet = getOrCreateSheet(CONFIG.SHEET_INCOME);
    var expSheet = getOrCreateSheet(CONFIG.SHEET_EXPENSES);
    
    var targetDate = new Date(parseInt(year), parseInt(month) - 1, 1);
    
    var totalInc = 0;
    if (incSheet.getLastRow() > 1) {
      var incData = incSheet.getRange(2, 2, incSheet.getLastRow() - 1, 5).getValues();
      incData.forEach(function(row) {
        var d = parseFlexDate_(row[0]);
        if (d && d < targetDate) {
          totalInc += parseFloat(row[4] || 0);
        }
      });
    }
    
    var totalExp = 0;
    if (expSheet.getLastRow() > 1) {
      var expData = expSheet.getRange(2, 2, expSheet.getLastRow() - 1, 3).getValues();
      expData.forEach(function(row) {
        var d = parseFlexDate_(row[0]);
        if (d && d < targetDate) {
          totalExp += parseFloat(row[2] || 0);
        }
      });
    }
    
    return totalInc - totalExp;
  } catch(e) {
    Logger.log('getOpeningBalance error: ' + e);
    return 0;
  }
}

function syncMaintToIncome(flat, mStr, yStr, now, mode) {
  try {
    var incSheet = getOrCreateSheet(CONFIG.SHEET_INCOME);
    ensureHeaders(incSheet, ['ID','Date','Month','Title','Description','Amount','Payment Mode','Receipt URL','Timestamp']);
    var entryId  = 'MAINT_' + flat.replace(' ','') + '_' + mStr + '_' + yStr;
    // Check duplicate
    if (incSheet.getLastRow() > 1) {
      var ids = incSheet.getRange(2, 1, incSheet.getLastRow()-1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (ids[i][0].toString() === entryId) return;
      }
    }
    
    var prevBal = getOpeningBalance(mStr, yStr);
    var MONTH_NAMES = MONTHS_FULL_LIST;
    var monthName = MONTH_NAMES[parseInt(mStr)-1] + ' ' + yStr;
    var dispName = resolveFlatDisplayName(flat, getFlatProfilesMap());
    incSheet.appendRow([
      entryId, new Date(), monthName,
      'Maintenance — ' + flat + ' (' + (dispName || flat) + ')',
      'Monthly Maintenance Payment. Last balance until previous month: ₹' + prevBal.toLocaleString('en-IN'),
      CONFIG.MAINTENANCE_RATE, mode || 'Online', '', now
    ]);
  } catch(e) { Logger.log('syncMaintToIncome: ' + e); }
}

function removeMaintFromIncome(flat, mStr, yStr) {
  try {
    var incSheet = getOrCreateSheet(CONFIG.SHEET_INCOME);
    if (incSheet.getLastRow() <= 1) return;
    var entryId = 'MAINT_' + flat.replace(' ','') + '_' + mStr + '_' + yStr;
    var ids = incSheet.getRange(2, 1, incSheet.getLastRow()-1, 1).getValues();
    for (var i = ids.length-1; i >= 0; i--) {
      if (ids[i][0].toString() === entryId) {
        incSheet.deleteRow(i+2);
        break;
      }
    }
  } catch(e) { Logger.log('removeMaintFromIncome: ' + e); }
}

// ============================================================
// WEB APP ENTRY POINT
// ============================================================
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : '';
  if (action === 'getNotifications') {
    var nFlat = (e.parameter.flat || '').toString();
    var nMob  = (e.parameter.mobile || '').toString();
    return ContentService.createTextOutput(JSON.stringify(getResidentNotifications(nFlat, nMob)))
      .setMimeType(ContentService.MimeType.JSON);
  }
  if (action === 'markNotificationRead') {
    var nId   = (e.parameter.id || '').toString();
    var rFlat = (e.parameter.flat || '').toString();
    return ContentService.createTextOutput(JSON.stringify(markNotificationRead(nId, rFlat)))
      .setMimeType(ContentService.MimeType.JSON);
  }
  if (action === 'getPublicSettings') {
    return ContentService.createTextOutput(JSON.stringify(getPublicAppSettings()))
      .setMimeType(ContentService.MimeType.JSON);
  }

  var page = (e && e.parameter && e.parameter.page) ? e.parameter.page : 'index';
  var resource = (e && e.parameter && e.parameter.resource) ? e.parameter.resource : null;
  
  // Serve manifest.json for PWA
  if (resource === 'manifest') {
    var manifestContent = HtmlService.createHtmlOutputFromFile('manifest.html').getContent();
    return ContentService.createTextOutput(manifestContent)
      .setMimeType(ContentService.MimeType.JSON);
  }
  
  // Serve service worker
  if (resource === 'sw') {
    var swContent = HtmlService.createHtmlOutputFromFile('service_worker.html').getContent();
    return ContentService.createTextOutput(swContent)
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  
  var file = (page === 'admin') ? 'admin' : 'index';
  if (page !== 'admin') trackVisitor();
  return HtmlService.createTemplateFromFile(file).evaluate()
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .setSandboxMode(HtmlService.SandboxMode.IFRAME)
    .addMetaTag('viewport', 'width=device-width,initial-scale=1')
    .setTitle(page === 'admin' ? 'Kala Residency Admin' : 'Kala Residency');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

// ============================================================
// FORCE RESET ADMIN — Run from Apps Script editor if login broken
// ============================================================
function forceResetAdmin() {
  var props = PropertiesService.getScriptProperties();
  props.deleteAllProperties();
  props.setProperties({
    adminUsername : 'admin',
    adminPassword : 'admin123',
    sessionToken  : '',
    resetOtp      : '',
    resetOtpExpiry: ''
  });
  Logger.log('✅ Force reset done. Login: admin / admin123');
  return '✅ Done. Login: admin / admin123';
}

// ============================================================
// SETUP — Run this once manually after deploy
// ============================================================
function setupAllSheets() {
  var sheets = [
    { name: CONFIG.SHEET_PAYMENTS,  headers: ['Timestamp','Flat/Shop','Name','Month(s)','Amount','Purpose','Payment ID','Status','Date','Time'] },
    { name: CONFIG.SHEET_INCOME,    headers: ['ID','Date','Month','Title','Description','Amount','Payment Mode','Receipt URL','Timestamp'] },
    { name: CONFIG.SHEET_EXPENSES,  headers: ['ID','Date','Description','Amount','Payment Mode','Category','Receipt URL','Timestamp'] },
    { name: FS.SHEET_CODES,         headers: ['Code','ForName','ForMobile','DurationMin','OneTimeUse','CreatedAt','ExpiresAt','Used','UsedBy','UsedAt'] },
    { name: FS.SHEET_REQUESTS,      headers: ['RequestTime','Name','Mobile','Flat','Status'] },
    { name: FS.SHEET_SESSIONS,      headers: ['Name','Mobile','Flat','Code','Action','SessionStart','SessionEnd','DurationUsed','Timestamp'] },
    { name: FS.SHEET_DOWNLOADS,     headers: ['UserName','Mobile','Flat','ReceiptName','ReceiptURL','DownloadTime'] },
    { name: CONFIG.SHEET_PENDING,   headers: ['ID','FlatID','FlatNumber','ChargeType','Description','Amount','CreatedAt','QRIncluded','QRIncludedAt','AdminCleared','ClearedAt','Status'] }
  ];

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  sheets.forEach(function(s) {
    var sheet = ss.getSheetByName(s.name);
    if (!sheet) sheet = ss.insertSheet(s.name);
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, s.headers.length)
        .setValues([s.headers])
        .setFontWeight('bold')
        .setBackground('#4338CA')
        .setFontColor('#ffffff');
      sheet.setFrozenRows(1);
    }
  });

  var props = PropertiesService.getScriptProperties();
  props.setProperties({
    adminUsername : 'admin',
    adminPassword : 'admin123',
    sessionToken  : '',
    resetOtp      : '',
    resetOtpExpiry: ''
  }, true);

  Logger.log('Setup complete. Admin reset to admin/admin123');
  return 'Setup complete! Admin: admin / admin123';
}

// ============================================================
// ADMIN AUTH — Simple & Reliable
// ============================================================
function adminLogin(username, password) {
  try {
    var props    = PropertiesService.getScriptProperties();
    var okUser   = props.getProperty('adminUsername') || 'admin';
    var okPass   = props.getProperty('adminPassword')  || 'admin123';

    if (username.trim() === okUser && password.trim() === okPass) {
      var token = 'KR_' + new Date().getTime() + '_' + Math.floor(Math.random() * 999999);
      props.setProperty('sessionToken', token);
      return { status: 'success', token: token };
    }
    return { status: 'error', message: 'Invalid username or password.' };
  } catch(e) {
    Logger.log('adminLogin: ' + e);
    return { status: 'error', message: 'Server error: ' + e.toString() };
  }
}

function verifySession(token) {
  try {
    var stored = PropertiesService.getScriptProperties().getProperty('sessionToken') || '';
    return { valid: !!(token && stored && token === stored) };
  } catch(e) { return { valid: false }; }
}

function changeAdminPassword(token, currentPassword, newPassword) {
  try {
    var props   = PropertiesService.getScriptProperties();
    var stored  = props.getProperty('sessionToken') || '';
    if (!token || token !== stored) return { status: 'error', message: 'Not authenticated.' };
    var curOk   = props.getProperty('adminPassword') || 'admin123';
    if (currentPassword.trim() !== curOk) return { status: 'error', message: 'Current password incorrect.' };
    props.setProperty('adminPassword', newPassword.trim());
    return { status: 'success' };
  } catch(e) {
    return { status: 'error', message: e.toString() };
  }
}

// ---- Email OTP Password Reset ----
var RECOVERY_EMAIL = 'dkapoore@gmail.com';

function sendPasswordResetOtp() {
  try {
    var props = PropertiesService.getScriptProperties();
    var otp    = Math.floor(100000 + Math.random() * 900000).toString();
    var expiry = new Date().getTime() + 10 * 60 * 1000;
    props.setProperty('resetOtp',       otp);
    props.setProperty('resetOtpExpiry', expiry.toString());

    var subject = 'Kala Residency Admin — Password Reset OTP';
    var body    =
      'Hello Admin,\n\n' +
      'Your password reset OTP for Kala Residency Admin Panel:\n\n' +
      '  OTP: ' + otp + '\n\n' +
      'This OTP is valid for 10 minutes.\n' +
      'If you did not request this, please ignore.\n\n' +
      'Kala Residency Society Management System';

    var recEmail = (getAppSettings_().recoveryEmail || RECOVERY_EMAIL).trim();
    MailApp.sendEmail(recEmail, subject, body);
    return { status: 'success', email: maskEmail(recEmail) };
  } catch(e) {
    Logger.log('sendPasswordResetOtp: ' + e);
    return { status: 'error', message: 'Email send failed: ' + e.toString() };
  }
}

function verifyOtpAndResetPassword(otp, newPassword) {
  try {
    var props      = PropertiesService.getScriptProperties();
    var storedOtp  = props.getProperty('resetOtp')       || '';
    var expiry     = parseInt(props.getProperty('resetOtpExpiry') || '0');

    if (!storedOtp)              return { status: 'error', message: 'No OTP requested. Please request first.' };
    if (new Date().getTime() > expiry) return { status: 'error', message: 'OTP expired. Please request a new one.' };
    if (otp.trim() !== storedOtp)      return { status: 'error', message: 'Incorrect OTP.' };
    if (!newPassword || newPassword.trim().length < 4) return { status: 'error', message: 'Password must be at least 4 characters.' };

    props.setProperty('adminPassword', newPassword.trim());
    props.setProperty('resetOtp',       '');
    props.setProperty('resetOtpExpiry', '');
    props.setProperty('sessionToken',   '');
    return { status: 'success' };
  } catch(e) {
    Logger.log('verifyOtpAndResetPassword: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

function maskEmail(email) {
  var parts = email.split('@');
  var name  = parts[0];
  var masked = name.substring(0, 2) + '****' + name.substring(name.length - 1);
  return masked + '@' + parts[1];
}

// ============================================================
// ADMIN PROFILE & UPI QR SETTINGS (PropertiesService)
// ============================================================
function getAppSettings_() {
  var props = PropertiesService.getScriptProperties();
  var defaults = {
    adminUsername    : props.getProperty('adminUsername') || 'admin',
    adminName        : 'Devendra Kapoore',
    adminDesignation : 'Secretary / Admin',
    adminMobile      : '9766893279',
    recoveryEmail    : RECOVERY_EMAIL,
    societyName      : 'Kala Residency',
    upiId            : '9766893279@kotak811',
    upiPayeeName     : 'DEVENDRA KAPOORE',
    maintenanceRate  : CONFIG.MAINTENANCE_RATE,
    adminWhatsapp    : '919766893279'
  };
  try {
    var raw = props.getProperty('appSettingsJson');
    if (raw) {
      var parsed = JSON.parse(raw);
      Object.keys(parsed).forEach(function(k) {
        if (parsed[k] !== undefined && parsed[k] !== null && parsed[k] !== '') {
          defaults[k] = parsed[k];
        }
      });
    }
  } catch(e) {}
  defaults.adminUsername = props.getProperty('adminUsername') || defaults.adminUsername || 'admin';
  defaults.maintenanceRate = parseFloat(defaults.maintenanceRate) || CONFIG.MAINTENANCE_RATE;
  return defaults;
}

function getPublicAppSettings() {
  try {
    var s = getAppSettings_();
    return {
      status          : 'success',
      upiId           : s.upiId,
      upiPayeeName    : s.upiPayeeName,
      maintenanceRate : s.maintenanceRate,
      adminWhatsapp   : s.adminWhatsapp,
      societyName     : s.societyName,
      adminName       : s.adminName,
      adminDesignation: s.adminDesignation
    };
  } catch(e) {
    return { status: 'error', message: e.toString() };
  }
}

function getAdminProfileSettings(token) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated.' };
    return { status: 'success', data: getAppSettings_() };
  } catch(e) {
    return { status: 'error', message: e.toString() };
  }
}

function saveAdminProfileSettings(token, payload) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated.' };
    payload = payload || {};
    var props = PropertiesService.getScriptProperties();
    var cur = getAppSettings_();

    if (payload.upiId !== undefined) {
      var upi = payload.upiId.toString().trim();
      if (!upi || upi.indexOf('@') < 1 || /\s/.test(upi)) {
        return { status: 'error', message: 'Valid UPI ID required (e.g. name@bank).' };
      }
      cur.upiId = upi;
    }
    if (payload.upiPayeeName !== undefined && payload.upiPayeeName.toString().trim()) {
      cur.upiPayeeName = payload.upiPayeeName.toString().trim();
    }
    if (payload.maintenanceRate !== undefined && payload.maintenanceRate !== '') {
      var rate = parseFloat(payload.maintenanceRate);
      if (isNaN(rate) || rate <= 0) return { status: 'error', message: 'Maintenance rate must be greater than 0.' };
      cur.maintenanceRate = rate;
    }
    if (payload.adminWhatsapp !== undefined && payload.adminWhatsapp.toString().trim()) {
      var wa = payload.adminWhatsapp.toString().replace(/\D/g, '');
      if (wa.length === 10) wa = '91' + wa;
      cur.adminWhatsapp = wa;
    }
    if (payload.adminName !== undefined && payload.adminName.toString().trim()) {
      cur.adminName = payload.adminName.toString().trim();
    }
    if (payload.adminDesignation !== undefined && payload.adminDesignation.toString().trim()) {
      cur.adminDesignation = payload.adminDesignation.toString().trim();
    }
    if (payload.adminMobile !== undefined && payload.adminMobile.toString().trim()) {
      cur.adminMobile = payload.adminMobile.toString().trim();
    }
    if (payload.societyName !== undefined && payload.societyName.toString().trim()) {
      cur.societyName = payload.societyName.toString().trim();
    }
    if (payload.recoveryEmail !== undefined && payload.recoveryEmail.toString().trim()) {
      var em = payload.recoveryEmail.toString().trim();
      if (em.indexOf('@') < 1) return { status: 'error', message: 'Enter valid Recovery Email.' };
      cur.recoveryEmail = em;
    }
    if (payload.adminUsername !== undefined && payload.adminUsername.toString().trim()) {
      var uname = payload.adminUsername.toString().trim();
      if (uname.length < 3) return { status: 'error', message: 'Admin username must be at least 3 characters.' };
      cur.adminUsername = uname;
      props.setProperty('adminUsername', uname);
    }

    props.setProperty('appSettingsJson', JSON.stringify(cur));
    return { status: 'success', data: cur };
  } catch(e) {
    Logger.log('saveAdminProfileSettings: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// ============================================================
// INCOME ENTRY — SAVE
// ============================================================
function saveIncomeEntry(entry) {
  try {
    var sheet = getOrCreateSheet(CONFIG.SHEET_INCOME);
    ensureHeaders(sheet, ['ID','Date','Month','Title','Description','Amount','Payment Mode','Receipt URL','Timestamp']);
    var id  = 'INC-' + new Date().getTime();
    var ts  = new Date();
    var dt  = entry.date ? new Date(entry.date) : ts;
    sheet.appendRow([
      id, dt, entry.month||'', entry.title||'', entry.description||'',
      parseFloat(entry.amount||0), entry.paymentMode||'Cash', entry.receiptUrl||'', ts
    ]);
    return { status: 'success', id: id };
  } catch(e) {
    Logger.log('saveIncomeEntry: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// Returns the flat list with resolved display names (tenant name if
// rented, else owner name from FlatProfiles, else the built-in default).
// Used by the Income tab's "Maintenance" dropdown AND the public
// payment page (to auto-fill the resident's name when they pick their flat).
function getFlatsList() {
  var profilesMap = getFlatProfilesMap();
  return ALL_FLATS.map(function(f) {
    return { flat: f, owner: resolveFlatDisplayName(f, profilesMap) };
  });
}

// ============================================================
// FLAT / OWNER PROFILES
// Sheet columns: Flat | OwnerName | OwnerMobile | TenantPresent | TenantName | TenantMobile | Email | LastUpdated | AadhaarFrontURL | AadhaarBackURL | FamilyMembersJSON | AppSource | RegisteredMobile
// ============================================================
var FLAT_PROFILE_HEADERS = ['Flat','OwnerName','OwnerMobile','TenantPresent','TenantName','TenantMobile','Email','LastUpdated','AadhaarFrontURL','AadhaarBackURL','FamilyMembersJSON','AppSource','RegisteredMobile'];

function ensureFlatProfileHeaders_(sheet) {
  ensureHeaders(sheet, FLAT_PROFILE_HEADERS);
  if (sheet.getLastRow() >= 1 && sheet.getLastColumn() < FLAT_PROFILE_HEADERS.length) {
    var startCol = sheet.getLastColumn() + 1;
    var extra = FLAT_PROFILE_HEADERS.slice(startCol - 1);
    if (extra.length) {
      sheet.getRange(1, startCol, 1, extra.length)
        .setValues([extra])
        .setFontWeight('bold')
        .setBackground('#4338CA')
        .setFontColor('#ffffff');
    }
  }
}

function uploadTenantDocToDrive_(flat, sideLabel, fileObj) {
  if (!fileObj || !fileObj.base64) return '';
  var root = getDriveFolder(CONFIG.DRIVE_ROOT, null);
  var tFolder = getDriveFolder('TenantDocs', root);
  var fFolder = getDriveFolder(flat.replace(/[^A-Za-z0-9_-]/g, '_'), tFolder);
  var mime = fileObj.mimeType || 'image/jpeg';
  var ext = (mime.indexOf('png') >= 0) ? 'png' : 'jpg';
  var fname = (fileObj.fileName || (flat.replace(/\s+/g,'_') + '_Aadhaar_' + sideLabel + '_' + new Date().getTime() + '.' + ext));
  var blob = Utilities.newBlob(Utilities.base64Decode(fileObj.base64), mime, fname);
  var file = fFolder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getUrl();
}

function parseFamilyJson_(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try {
    var arr = JSON.parse(raw.toString());
    return Array.isArray(arr) ? arr : [];
  } catch(e) { return []; }
}

function getFlatProfilesSheet() {
  return getOrCreateSheet('FlatProfiles');
}

function getFlatProfiles() {
  try {
    var sheet = getFlatProfilesSheet();
    ensureFlatProfileHeaders_(sheet);
    var tz = Session.getScriptTimeZone();
    var savedByFlat = {};
    if (sheet.getLastRow() > 1) {
      var numCols = Math.max(8, Math.min(13, sheet.getLastColumn()));
      var vals = sheet.getRange(2, 1, sheet.getLastRow()-1, numCols).getValues();
      vals.forEach(function(row) {
        if (!row[0]) return;
        var fKey = row[0].toString().trim();
        var tPresent = (row[3] === true || String(row[3]).trim().toLowerCase() === 'yes');
        var oMob = (row[2] || '').toString().trim();
        var tMob = (row[5] || '').toString().trim();
        var regMob = (numCols >= 13 && row[12]) ? row[12].toString().trim() : (tPresent && tMob ? tMob : (oMob || tMob));
        savedByFlat[fKey] = {
          flat: fKey,
          ownerName: (row[1] || '').toString().trim(),
          ownerMobile: oMob,
          tenantPresent: tPresent,
          tenantName: (row[4] || '').toString().trim(),
          tenantMobile: tMob,
          email: (row[6] || '').toString().trim(),
          lastUpdated: fmtCellDate_(row[7], tz, 'dd/MM/yyyy HH:mm:ss'),
          aadhaarFrontUrl: numCols >= 9 ? (row[8] || '').toString().trim() : '',
          aadhaarBackUrl: numCols >= 10 ? (row[9] || '').toString().trim() : '',
          familyMembers: numCols >= 11 ? parseFamilyJson_(row[10]) : [],
          appSource: numCols >= 12 ? (row[11] || '').toString().trim() : '',
          registeredMobile: regMob,
          saved: true
        };
      });
    }
    // Always merge all 21 flats so the Settings directory shows every flat reliably
    var data = ALL_FLATS.map(function(f) {
      if (savedByFlat[f]) return savedByFlat[f];
      return {
        flat: f,
        ownerName: FLAT_NAMES_MAP[f] || '',
        ownerMobile: '',
        tenantPresent: false,
        tenantName: '',
        tenantMobile: '',
        email: '',
        lastUpdated: '',
        aadhaarFrontUrl: '',
        aadhaarBackUrl: '',
        familyMembers: [],
        appSource: '',
        registeredMobile: '',
        saved: false
      };
    });
    // Include any non-standard flats/shops if added in sheet
    Object.keys(savedByFlat).forEach(function(k) {
      if (ALL_FLATS.indexOf(k) === -1) data.push(savedByFlat[k]);
    });
    return { status: 'success', data: data };
  } catch(e) {
    Logger.log('getFlatProfiles: ' + e);
    return { status: 'error', data: [], message: e.toString() };
  }
}

function saveFlatProfile(profile) {
  try {
    profile = profile || {};
    var flat = (profile.flat || '').toString().trim();
    if (!flat) return { status: 'error', message: 'Flat is required' };

    var sheet = getFlatProfilesSheet();
    ensureFlatProfileHeaders_(sheet);
    var tz  = Session.getScriptTimeZone();
    var now = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    var tenantPresent = !!profile.tenantPresent;

    // Look up existing row so we never drop existing Aadhaar URLs unless replaced
    var existingRowIdx = -1;
    var exFront = '', exBack = '', exAppSrc = '';
    if (sheet.getLastRow() > 1) {
      var readCols = Math.max(8, Math.min(13, sheet.getLastColumn()));
      var vals = sheet.getRange(2, 1, sheet.getLastRow()-1, readCols).getValues();
      for (var i = 0; i < vals.length; i++) {
        if (vals[i][0].toString().trim() === flat) {
          existingRowIdx = i + 2;
          if (readCols >= 9)  exFront  = (vals[i][8]  || '').toString().trim();
          if (readCols >= 10) exBack   = (vals[i][9]  || '').toString().trim();
          if (readCols >= 12) exAppSrc = (vals[i][11] || '').toString().trim();
          break;
        }
      }
    }

    var frontUrl = (profile.aadhaarFrontUrl !== undefined) ? (profile.aadhaarFrontUrl || '').toString().trim() : exFront;
    var backUrl  = (profile.aadhaarBackUrl  !== undefined) ? (profile.aadhaarBackUrl  || '').toString().trim() : exBack;
    if (profile.aadhaarFrontFile && profile.aadhaarFrontFile.base64) {
      frontUrl = uploadTenantDocToDrive_(flat, 'Front', profile.aadhaarFrontFile);
    }
    if (profile.aadhaarBackFile && profile.aadhaarBackFile.base64) {
      backUrl = uploadTenantDocToDrive_(flat, 'Back', profile.aadhaarBackFile);
    }

    var famList = Array.isArray(profile.familyMembers) ? profile.familyMembers : parseFamilyJson_(profile.familyMembers);
    famList = famList.filter(function(m) { return m && (m.name || '').toString().trim(); });
    var famJson = famList.length ? JSON.stringify(famList) : '';

    var oMob = (profile.ownerMobile || '').toString().trim();
    var tMob = tenantPresent ? (profile.tenantMobile || '').toString().trim() : '';
    var regMob = (profile.registeredMobile || '').toString().trim() || (tenantPresent && tMob ? tMob : (oMob || tMob));
    var appSrc = (profile.appSource || exAppSrc || 'Admin').toString().trim();

    var rowData = [
      flat,
      profile.ownerName || '',
      oMob,
      tenantPresent ? 'Yes' : 'No',
      tenantPresent ? (profile.tenantName || '') : '',
      tMob,
      profile.email || '',
      now,
      tenantPresent ? frontUrl : (frontUrl || ''),
      tenantPresent ? backUrl  : (backUrl  || ''),
      famJson,
      appSrc,
      regMob
    ];

    if (existingRowIdx > 0) {
      sheet.getRange(existingRowIdx, 1, 1, 13).setValues([rowData]);
    } else {
      sheet.appendRow(rowData);
    }

    return {
      status: 'success',
      aadhaarFrontUrl: frontUrl,
      aadhaarBackUrl: backUrl,
      familyMembers: famList,
      registeredMobile: regMob
    };
  } catch(e) {
    Logger.log('saveFlatProfile: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

function extractDriveFileId_(url) {
  if (!url) return '';
  var s = url.toString().trim();
  var m1 = s.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (m1 && m1[1]) return m1[1];
  var m2 = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return (m2 && m2[1]) ? m2[1] : '';
}

function readDriveImageAsDataUrl_(url) {
  try {
    var fid = extractDriveFileId_(url);
    if (!fid) return '';
    var file = DriveApp.getFileById(fid);
    var blob = file.getBlob();
    var mime = blob.getContentType() || 'image/jpeg';
    return 'data:' + mime + ';base64,' + Utilities.base64Encode(blob.getBytes());
  } catch(e) {
    Logger.log('readDriveImageAsDataUrl_: ' + e);
    return '';
  }
}

function getTenantAadhaarImagesBase64(token, flat) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated.' };
    flat = (flat || '').toString().trim();
    if (!flat) return { status: 'error', message: 'Flat is required.' };
    var profMap = getFlatProfilesMap();
    var p = profMap[flat];
    if (!p) return { status: 'success', frontDataUrl: '', backDataUrl: '' };
    return {
      status: 'success',
      flat: flat,
      frontDataUrl: readDriveImageAsDataUrl_(p.aadhaarFrontUrl),
      backDataUrl: readDriveImageAsDataUrl_(p.aadhaarBackUrl)
    };
  } catch(e) {
    Logger.log('getTenantAadhaarImagesBase64: ' + e);
    return { status: 'error', message: e.toString(), frontDataUrl: '', backDataUrl: '' };
  }
}

// ============================================================
// OTHER CONTACTS (Watchman, Electrician, Drainage Cleaner, etc.)
// Sheet columns: ID | Role | Name | Mobile | LastUpdated
// ============================================================
function getOtherContactsSheet() {
  return getOrCreateSheet('OtherContacts');
}

function getOtherContacts() {
  try {
    var sheet = getOtherContactsSheet();
    ensureHeaders(sheet, ['ID','Role','Name','Mobile','LastUpdated']);
    var tz = Session.getScriptTimeZone();
    var data = [];
    if (sheet.getLastRow() > 1) {
      var vals = sheet.getRange(2, 1, sheet.getLastRow()-1, 5).getValues();
      vals.forEach(function(row, idx) {
        if (!row[1] && !row[2] && !row[3]) return;
        data.push({
          id: (row[0] || ('ROW_' + (idx + 2))).toString().trim(),
          role: (row[1] || '').toString().trim(),
          name: (row[2] || '').toString().trim(),
          mobile: (row[3] || '').toString().trim(),
          lastUpdated: fmtCellDate_(row[4], tz, 'dd/MM/yyyy HH:mm:ss')
        });
      });
    }
    return { status: 'success', data: data };
  } catch(e) {
    Logger.log('getOtherContacts: ' + e);
    return { status: 'error', data: [], message: e.toString() };
  }
}

function saveOtherContact(contact) {
  try {
    var name = (contact.name || '').toString().trim();
    if (!name) return { status: 'error', message: 'Name is required' };

    var sheet = getOtherContactsSheet();
    ensureHeaders(sheet, ['ID','Role','Name','Mobile','LastUpdated']);
    var tz  = Session.getScriptTimeZone();
    var now = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    var editId = (contact.id || '').toString().trim();

    if (editId && sheet.getLastRow() > 1) {
      var vals = sheet.getRange(2, 1, sheet.getLastRow()-1, 1).getValues();
      for (var i = 0; i < vals.length; i++) {
        if (vals[i][0].toString().trim() === editId) {
          sheet.getRange(i + 2, 2, 1, 4).setValues([[contact.role || '', name, contact.mobile || '', now]]);
          return { status: 'success', id: editId };
        }
      }
    }

    var id  = 'CT-' + new Date().getTime();
    sheet.appendRow([id, contact.role || '', name, contact.mobile || '', now]);
    return { status: 'success', id: id };
  } catch(e) {
    Logger.log('saveOtherContact: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

function deleteOtherContact(id) {
  try {
    var sheet = getOtherContactsSheet();
    if (sheet.getLastRow() > 1) {
      var vals = sheet.getRange(2, 1, sheet.getLastRow()-1, 1).getValues();
      for (var i = 0; i < vals.length; i++) {
        if (vals[i][0].toString().trim() === id) {
          sheet.deleteRow(i + 2);
          return { status: 'success' };
        }
      }
    }
    return { status: 'error', message: 'Contact not found' };
  } catch(e) {
    Logger.log('deleteOtherContact: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// ============================================================
// PENDING CHARGES  (Flat-wise, one-time QR inclusion, admin-only clearance)
// Sheet columns:
//  ID | FlatID | FlatNumber | ChargeType | Description | Amount | CreatedAt |
//  QRIncluded | QRIncludedAt | AdminCleared | ClearedAt | Status
// Status: active | included_in_qr | cleared_by_admin
//
// CORE RULE: QRIncluded and AdminCleared are two SEPARATE flags.
//   - QRIncluded  -> the amount has been folded into a QR ONCE. Never
//                     re-added to a future QR once true.
//   - AdminCleared-> the charge is fully closed. Only an authenticated
//                     Admin can set this via clearPendingCharge(). QR
//                     generation, UPI payment, or payment-success
//                     detection must NEVER set this to true.
// ============================================================
function getPendingChargesSheet() {
  var sheet = getOrCreateSheet(CONFIG.SHEET_PENDING);
  ensureHeaders(sheet, ['ID','FlatID','FlatNumber','ChargeType','Description','Amount','CreatedAt','QRIncluded','QRIncludedAt','AdminCleared','ClearedAt','Status']);
  return sheet;
}

// Simple session check shared by every admin-only pending-charge action.
function isAdminAuthed_(token) {
  try {
    var stored = PropertiesService.getScriptProperties().getProperty('sessionToken') || '';
    return !!(token && stored && token === stored);
  } catch(e) { return false; }
}

// Internal helper — reads every pending-charge row into plain objects,
// keeping the 1-based sheet row index so callers can update rows in place.
function readPendingChargeRows_() {
  var sheet = getPendingChargesSheet();
  var tz = Session.getScriptTimeZone();
  var rows = [];
  if (sheet.getLastRow() > 1) {
    var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 12).getValues();
    for (var i = 0; i < vals.length; i++) {
      var r = vals[i];
      if (!r[0]) continue;
      rows.push({
        rowIndex: i + 2,
        id: r[0].toString(),
        flatId: (r[1] || '').toString(),
        flatNumber: (r[2] || '').toString().trim(),
        chargeType: (r[3] || '').toString(),
        description: (r[4] || '').toString(),
        amount: parseFloat(r[5] || 0),
        createdAt: fmtCellDate_(r[6], tz, 'dd/MM/yyyy HH:mm:ss'),
        qrIncluded: (r[7] === true || String(r[7]).trim() === 'Yes'),
        qrIncludedAt: fmtCellDate_(r[8], tz, 'dd/MM/yyyy HH:mm:ss'),
        adminCleared: (r[9] === true || String(r[9]).trim() === 'Yes'),
        clearedAt: fmtCellDate_(r[10], tz, 'dd/MM/yyyy HH:mm:ss'),
        status: (r[11] || 'active').toString()
      });
    }
  }
  return rows;
}

// ---- ADMIN: list every pending charge for the management panel ----
function getAllPendingCharges() {
  try {
    var rows = readPendingChargeRows_().map(function(r) {
      return {
        id: r.id, flatId: r.flatId, flatNumber: r.flatNumber, chargeType: r.chargeType,
        description: r.description, amount: r.amount, createdAt: r.createdAt,
        qrIncluded: r.qrIncluded, qrIncludedAt: r.qrIncludedAt,
        adminCleared: r.adminCleared, clearedAt: r.clearedAt, status: r.status
      };
    });
    rows.sort(function(a, b) {
      var da = parseFlexDate_(a.createdAt), db = parseFlexDate_(b.createdAt);
      return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
    });
    return { status: 'success', data: rows };
  } catch(e) {
    Logger.log('getAllPendingCharges: ' + e);
    return { status: 'error', data: [], message: e.toString() };
  }
}

// ---- ADMIN: safely mark duplicate uncleared PendingCharges rows as cleared_duplicate ----
function cleanupDuplicatePendingCharges(token) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated.' };
    var sheet = getPendingChargesSheet();
    var rows = readPendingChargeRows_();
    var tz = Session.getScriptTimeZone();
    var now = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    var seen = {};
    var clearedCount = 0;
    rows.forEach(function(r) {
      if (r.adminCleared) return;
      var k = r.flatNumber + '|' + r.chargeType.toLowerCase().trim() + '|' + r.description.toLowerCase().trim() + '|' + r.amount;
      // Also catch "October Maintenance" vs "October month maintenance pending" on same flat+amount
      var mMatch = (r.chargeType + ' ' + r.description).toLowerCase().match(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/);
      if (mMatch && (r.chargeType + ' ' + r.description).toLowerCase().indexOf('maint') !== -1) {
        k = r.flatNumber + '|maint|' + mMatch[1] + '|' + r.amount;
      }
      if (seen[k]) {
        sheet.getRange(r.rowIndex, 10, 1, 3).setValues([['Yes', now, 'cleared_duplicate']]);
        clearedCount++;
      } else {
        seen[k] = true;
      }
    });
    return { status: 'success', clearedCount: clearedCount };
  } catch(e) {
    return { status: 'error', message: e.toString() };
  }
}

// ---- ADMIN: add a new pending charge for a flat ----
function addPendingCharge(token, payload) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated. Please login again.' };
    payload = payload || {};
    var flat = (payload.flatNumber || '').toString().trim();
    var amount = parseFloat(payload.amount || 0);
    if (!flat) return { status: 'error', message: 'Flat is required.' };
    if (!amount || amount <= 0) return { status: 'error', message: 'Enter a valid pending amount.' };

    var sheet = getPendingChargesSheet();
    var id = 'PC-' + new Date().getTime();
    var tz = Session.getScriptTimeZone();
    var now = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');

    sheet.appendRow([
      id, flat, flat,
      (payload.chargeType || 'Pending Charge').toString().trim(),
      (payload.description || '').toString().trim(),
      amount, now, 'No', '', 'No', '', 'active'
    ]);
    return { status: 'success', id: id };
  } catch(e) {
    Logger.log('addPendingCharge: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// ---- ADMIN: edit an existing charge (blocked once admin-cleared) ----
function editPendingCharge(token, payload) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated. Please login again.' };
    payload = payload || {};
    var id = (payload.id || '').toString().trim();
    if (!id) return { status: 'error', message: 'Missing charge id.' };

    var sheet = getPendingChargesSheet();
    var rows = readPendingChargeRows_();
    var target = null;
    for (var i = 0; i < rows.length; i++) { if (rows[i].id === id) { target = rows[i]; break; } }
    if (!target) return { status: 'error', message: 'Pending charge not found.' };
    if (target.adminCleared) return { status: 'error', message: 'Cannot edit — this charge has already been cleared by Admin.' };

    var amount = (payload.amount !== undefined && payload.amount !== '') ? parseFloat(payload.amount) : target.amount;
    if (!amount || amount <= 0) return { status: 'error', message: 'Enter a valid amount.' };

    sheet.getRange(target.rowIndex, 4, 1, 3).setValues([[
      (payload.chargeType !== undefined && payload.chargeType !== '') ? payload.chargeType : target.chargeType,
      (payload.description !== undefined) ? payload.description : target.description,
      amount
    ]]);
    return { status: 'success' };
  } catch(e) {
    Logger.log('editPendingCharge: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// ---- ADMIN: manually clear/stop a pending charge ----
// This is the ONLY function allowed to set AdminCleared = true. QR
// generation and payment-success detection must never call this.
function clearPendingCharge(token, id) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated. Please login again.' };
    id = (id || '').toString().trim();
    if (!id) return { status: 'error', message: 'Missing charge id.' };

    var sheet = getPendingChargesSheet();
    var rows = readPendingChargeRows_();
    var target = null;
    for (var i = 0; i < rows.length; i++) { if (rows[i].id === id) { target = rows[i]; break; } }
    if (!target) return { status: 'error', message: 'Pending charge not found.' };
    if (target.adminCleared) return { status: 'success' }; // already cleared, idempotent

    var tz = Session.getScriptTimeZone();
    var now = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    sheet.getRange(target.rowIndex, 10, 1, 3).setValues([['Yes', now, 'cleared_by_admin']]); // AdminCleared, ClearedAt, Status
    return { status: 'success' };
  } catch(e) {
    Logger.log('clearPendingCharge: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// ---- USER-FACING (read-only): pending summary for the payment page ----
// Never mutates QRIncluded — used purely to render the reminder banner
// and the "already included" note before a QR is generated.
function getFlatPendingSummary(flat) {
  try {
    flat = (flat || '').toString().trim();
    var active = readPendingChargeRows_().filter(function(r) {
      return r.flatNumber === flat && !r.adminCleared;
    });
    var notYetIncluded = active.filter(function(r) { return !r.qrIncluded; });
    var alreadyIncluded = active.filter(function(r) { return r.qrIncluded; });
    var sum = function(arr) { return arr.reduce(function(s, r) { return s + r.amount; }, 0); };

    return {
      status: 'success',
      flat: flat,
      hasActive: active.length > 0,
      hasAlreadyIncluded: alreadyIncluded.length > 0,
      hasNotYetIncluded: notYetIncluded.length > 0,
      totalActive: sum(active),
      totalNotYetIncluded: sum(notYetIncluded),
      totalAlreadyIncluded: sum(alreadyIncluded),
      charges: active.map(function(r) {
        return { id: r.id, chargeType: r.chargeType, description: r.description, amount: r.amount, qrIncluded: r.qrIncluded };
      })
    };
  } catch(e) {
    Logger.log('getFlatPendingSummary: ' + e);
    return { status: 'error', message: e.toString(), hasActive: false, charges: [] };
  }
}

// ============================================================
// CENTRALIZED PAYABLE-AMOUNT CALCULATION — the single source of truth
// used by every QR/payment flow. This is the ONLY function that ever
// flips QRIncluded from false to true. It never touches AdminCleared.
//
//   calculatePayableAmount(flatId, currentCharge)
//   1. currentCharge is whatever the flow already computed (e.g.
//      maintenance months x rate).
//   2. Fetch the flat's active (not admin-cleared) pending charges.
//   3. Sum those with QRIncluded = false, add to currentCharge, and
//      flip them to QRIncluded = true (one-time only, right here).
//   4. Charges with QRIncluded = true are left untouched and are NOT
//      added again — but they stay active until Admin clears them.
// ============================================================
function calculatePayableAmount(flatId, currentCharge) {
  try {
    var flat = (flatId || '').toString().trim();
    var current = parseFloat(currentCharge || 0);
    var sheet = getPendingChargesSheet();
    var rows = readPendingChargeRows_().filter(function(r) { return r.flatNumber === flat && !r.adminCleared; });

    var toIncludeNow = rows.filter(function(r) { return !r.qrIncluded; });
    var alreadyIncluded = rows.filter(function(r) { return r.qrIncluded; }); // active BEFORE this call

    var tz = Session.getScriptTimeZone();
    var now = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    var pendingIncludedNowAmount = 0;

    toIncludeNow.forEach(function(r) {
      pendingIncludedNowAmount += r.amount;
      sheet.getRange(r.rowIndex, 8, 1, 2).setValues([['Yes', now]]);       // QRIncluded, QRIncludedAt
      sheet.getRange(r.rowIndex, 12, 1, 1).setValues([['included_in_qr']]); // Status
    });

    var pendingAlreadyIncludedAmount = alreadyIncluded.reduce(function(s, r) { return s + r.amount; }, 0);

    return {
      status: 'success',
      flat: flat,
      currentCharge: current,
      pendingIncludedNowAmount: pendingIncludedNowAmount,
      pendingIncludedNow: toIncludeNow.map(function(r) { return { id: r.id, chargeType: r.chargeType, amount: r.amount }; }),
      pendingAlreadyIncludedAmount: pendingAlreadyIncludedAmount,
      hasActivePendingReminder: alreadyIncluded.length > 0,
      totalPayable: current + pendingIncludedNowAmount
    };
  } catch(e) {
    Logger.log('calculatePayableAmount: ' + e);
    var fallback = parseFloat(currentCharge || 0);
    return { status: 'error', message: e.toString(), currentCharge: fallback, pendingIncludedNowAmount: 0, totalPayable: fallback };
  }
}

// Saves a maintenance/water-tank/other-charges collection from the Income
// tab. Records ONE income entry for the total amount, and — for the
// "Maintenance" purpose only — marks each selected month as Paid in the
// Maintenance sheet so the Maintenance tab and Income records stay in sync.
function saveMaintenanceIncomeEntry(payload) {
  try {
    var flat        = (payload.flat || '').toString().trim();
    var months      = payload.months || [];
    var year        = (payload.year || '').toString().trim();
    var purpose     = payload.purpose || 'Maintenance';
    var amount      = parseFloat(payload.amount || 0);
    var paymentMode = payload.paymentMode || 'Cash';
    var receiptUrl  = payload.receiptUrl || '';
    var date        = payload.date;
    var remark      = (payload.remark || '').toString().trim();
    var isAdjustment = !!payload.isAdjustment;
    var adjDesc     = (payload.adjustmentDescription || '').toString().trim();

    if (!flat || !months.length || !year || !amount) {
      return { status: 'error', message: 'Please fill Flat, Month(s), Year and Amount' };
    }
    if (isAdjustment && !adjDesc) {
      return { status: 'error', message: 'Please describe what the owner paid for' };
    }

    var tz = Session.getScriptTimeZone();
    var now = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    var dateStr = Utilities.formatDate(date ? new Date(date) : new Date(), tz, 'dd/MM/yyyy');
    var MONTH_NAMES = ['January','February','March','April','May','June',
                       'July','August','September','October','November','December'];

    var monthLabels = months.map(function(m) { return MONTH_NAMES[parseInt(m, 10) - 1]; });
    var monthListStr = monthLabels.join(', ') + ' ' + year;
    var ownerName = resolveFlatDisplayName(flat, getFlatProfilesMap());
    var effectiveMode = isAdjustment ? 'Adjustment' : paymentMode;

    // 1. One income record for the total amount — this is what "settles"
    //    the flat's maintenance, whether real cash came in or it's an
    //    adjustment against an expense the owner covered directly.
    var incSheet = getOrCreateSheet(CONFIG.SHEET_INCOME);
    ensureHeaders(incSheet, ['ID','Date','Month','Title','Description','Amount','Payment Mode','Receipt URL','Timestamp']);
    var entryId = 'INC-' + new Date().getTime();
    var title = purpose + ' — ' + flat + (ownerName ? ' (' + ownerName + ')' : '') + (isAdjustment ? ' [Adjustment]' : '');
    var desc  = 'For: ' + monthListStr +
                (remark ? ' | Remark: ' + remark : '') +
                (isAdjustment ? ' | Adjusted against: ' + adjDesc : '');
    incSheet.appendRow([
      entryId, date ? new Date(date) : new Date(), monthListStr, title, desc,
      amount, effectiveMode, receiptUrl, now
    ]);

    // 1b. If it's an adjustment, ALSO log a matching Expense record so the
    //     books show what the money was actually spent on — net effect on
    //     the balance is zero (income and expense cancel out), but both
    //     sides are fully documented for the audit trail.
    if (isAdjustment) {
      var expSheet = getOrCreateSheet(CONFIG.SHEET_EXPENSES);
      ensureHeaders(expSheet, ['ID','Date','Description','Amount','Payment Mode','Category','Receipt URL','Timestamp']);
      var expId = 'EXP-' + new Date().getTime();
      expSheet.appendRow([
        expId, dateStr,
        adjDesc + ' (paid directly by ' + flat + (ownerName ? ' - ' + ownerName : '') + ', adjusted against maintenance)',
        amount, 'Adjustment', 'Maintenance Adjustment', receiptUrl, now
      ]);
    }

    // 2. Mark each selected month Paid in the Maintenance sheet
    //    (only for the "Maintenance" purpose — Water Tank / Other Charges
    //    are separate collections and shouldn't clear maintenance dues)
    if (purpose === 'Maintenance') {
      var maintRemark = isAdjustment ? ('Adjustment: ' + adjDesc) : (remark || 'Recorded via Income tab');
      months.forEach(function(m) {
        var mStr = normMonth(m);
        markOrCreateMaintenanceRow(flat, mStr, year, 'Paid', effectiveMode, maintRemark, now);
        clearMatchingMonthPendingCharges_(flat, mStr, year, now);
      });
    }

    return { status: 'success', id: entryId };
  } catch(e) {
    Logger.log('saveMaintenanceIncomeEntry: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// ============================================================
// EXPENSE ENTRY — SAVE
// ============================================================
function saveExpenseEntry(entry) {
  try {
    var sheet = getOrCreateSheet(CONFIG.SHEET_EXPENSES);
    ensureHeaders(sheet, ['ID','Date','Description','Amount','Payment Mode','Category','Receipt URL','Timestamp']);
    var id  = 'EXP-' + new Date().getTime();
    var ts  = new Date();
    var dt  = entry.date ? new Date(entry.date) : ts;
    sheet.appendRow([
      id, dt, entry.description||'', parseFloat(entry.amount||0),
      entry.paymentMode||'Cash', entry.category||'Other', entry.receiptUrl||'', ts
    ]);
    return { status: 'success', id: id };
  } catch(e) {
    Logger.log('saveExpenseEntry: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// ============================================================
// READ SHEET DATA — Universal helper
// ============================================================
function readSheetData(sheet, monthFilter, yearFilter, isExpense) {
  if (sheet.getLastRow() <= 1) return [];
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var data    = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
  var dateIdx = headers.indexOf('Date');
  var tz      = Session.getScriptTimeZone();
  var rows    = [];

  for (var i = 0; i < data.length; i++) {
    var row = data[i];
    if (!row[0] && !row[1]) continue;

    var rawDate = (dateIdx >= 0) ? row[dateIdx] : null;
    var d;
    if (rawDate instanceof Date && !isNaN(rawDate.getTime())) {
      d = rawDate;
    } else if (typeof rawDate === 'string' && rawDate.trim()) {
      d = parseFlexDate_(rawDate);
    } else {
      continue;
    }
    if (!d || isNaN(d.getTime())) continue;

    if (monthFilter && monthFilter !== 'all') {
      var rm = (d.getMonth() + 1).toString();
      if (rm.length === 1) rm = '0' + rm;
      if (rm !== monthFilter.toString()) continue;
    }
    if (yearFilter && d.getFullYear().toString() !== yearFilter.toString()) continue;

    var obj = {};
    for (var j = 0; j < headers.length; j++) {
      var key = headers[j].toString().toLowerCase().replace(/\s+/g, '_').replace(/\//g, '_');
      var val = row[j];
      if (val instanceof Date && !isNaN(val.getTime())) {
        val = Utilities.formatDate(val, tz, 'dd/MM/yyyy');
      }
      obj[key] = val;
    }
    obj.amount      = parseFloat(obj.amount) || 0;
    obj.type        = isExpense ? 'expense' : 'income';
    obj.date        = Utilities.formatDate(d, tz, 'dd/MM/yyyy');
    obj.id          = obj.id || '';
    obj.receipt_url = obj.receipt_url || '';
    rows.push(obj);
  }
  return rows;
}

// ============================================================
// GET ALL ENTRIES — Admin Records
// ============================================================
function getAllEntries(type, month, year) {
  try {
    var isExp = (type === 'expense');
    var sheet = getOrCreateSheet(isExp ? CONFIG.SHEET_EXPENSES : CONFIG.SHEET_INCOME);
    var data = readSheetData(sheet, month||'all', year||new Date().getFullYear().toString(), isExp);
    var openingBalance = 0;
    if (month && month !== 'all' && year) {
      openingBalance = getOpeningBalance(month, year);
    }
    return { 
      status: 'success', 
      data: data, 
      openingBalance: openingBalance 
    };
  } catch(e) {
    return { status:'error', data:[], message: e.toString() };
  }
}

// ============================================================
// DASHBOARD DATA — Finance Tab
// ============================================================
function getDashboardData(month, year) {
  try {
    var incSheet = getOrCreateSheet(CONFIG.SHEET_INCOME);
    var expSheet = getOrCreateSheet(CONFIG.SHEET_EXPENSES);
    var income   = readSheetData(incSheet, month, year, false);
    var expenses = readSheetData(expSheet, month, year, true);
    var openingBalance = 0;
    if (month && month !== 'all' && year) {
      openingBalance = getOpeningBalance(month, year);
    }
    return {
      income  : income,
      expenses: expenses,
      openingBalance: openingBalance,
      summary : {
        totalIncome : income.reduce(function(s,e){ return s+e.amount; }, 0),
        totalExpense: expenses.reduce(function(s,e){ return s+e.amount; }, 0)
      }
    };
  } catch(e) {
    Logger.log('getDashboardData: ' + e);
    return { income:[], expenses:[], summary:{ totalIncome:0, totalExpense:0 } };
  }
}

// ============================================================
// DELETE ENTRY
// ============================================================
function deleteEntry(type, id) {
  try {
    var sheet = getOrCreateSheet(type==='expense' ? CONFIG.SHEET_EXPENSES : CONFIG.SHEET_INCOME);
    if (sheet.getLastRow() <= 1) return { status:'error', message:'No data' };
    var ids = sheet.getRange(2, 1, sheet.getLastRow()-1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (ids[i][0].toString() === id.toString()) {
        sheet.deleteRow(i+2);
        return { status:'success' };
      }
    }
    return { status:'error', message:'Not found' };
  } catch(e) {
    return { status:'error', message: e.toString() };
  }
}

// ============================================================
// RECEIPT UPLOAD → DRIVE
// ============================================================
function uploadReceiptToDrive(fileData) {
  try {
    var root      = getDriveFolder(CONFIG.DRIVE_ROOT, null);
    var now       = fileData.date ? new Date(fileData.date) : new Date();
    var mFolder   = getDriveFolder(Utilities.formatDate(now, Session.getScriptTimeZone(), 'MMMM_yyyy'), root);
    var rFolder   = getDriveFolder('receipts', mFolder);
    var blob      = Utilities.newBlob(Utilities.base64Decode(fileData.base64), fileData.mimeType, fileData.fileName);
    var file      = rFolder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return { status:'success', url: file.getUrl(), id: file.getId() };
  } catch(e) {
    Logger.log('uploadReceiptToDrive: ' + e);
    return { status:'error', message: e.toString() };
  }
}

// ============================================================
// SAVE PAYMENT TO SHEET + SYNC "QR Generated" TO MAINTENANCE
// ============================================================
function saveToSheet(formData) {
  try {
    var sheet = getOrCreateSheet(CONFIG.SHEET_PAYMENTS);
    ensureHeaders(sheet, ['Timestamp','Flat/Shop','Name','Month(s)','Amount','Purpose','Payment ID','Status','Date','Time','Year','MonthsCSV','PendingIDs','ConfirmedAt']);
    var ts = new Date();
    var tz = Session.getScriptTimeZone();
    var nowStr = Utilities.formatDate(ts, tz, 'dd/MM/yyyy HH:mm:ss');
    var flat = (formData.flat || '').toString().trim();
    var amt = parseFloat(formData.amount || 0);
    var purpose = (formData.purpose || 'Maintenance').toString().trim();
    var paymentId = (formData.paymentId || ('KRP' + ts.getTime().toString().slice(-6))).toString().trim();
    var status = (formData.status || 'generated').toString().trim();
    var yearStr = (formData.year || '').toString().trim();
    var monthsCsv = (formData.monthsCsv || '').toString().trim();
    var pendingIdsCsv = (formData.pendingIdsCsv || '').toString().trim();

    sheet.appendRow([
      ts, flat, formData.name || '', formData.month || '',
      amt, purpose, paymentId, status,
      Utilities.formatDate(ts, tz, 'dd/MM/yyyy'),
      Utilities.formatDate(ts, tz, 'HH:mm:ss'),
      yearStr, monthsCsv, pendingIdsCsv, ''
    ]);

    // When QR is generated for Maintenance, update Maintenance sheet to "QR Generated" (only if not already Paid)
    if (status === 'generated' && (formData.isMaintenance || purpose.toLowerCase().indexOf('maintenance') === 0)) {
      var parsedMonths = [];
      if (monthsCsv && yearStr) {
        monthsCsv.split(',').forEach(function(m) {
          var mm = normMonth(m);
          if (mm) parsedMonths.push({ mStr: mm, yStr: yearStr });
        });
      }
      if (!parsedMonths.length) {
        parsedMonths = parseMonthsFromLabel_(formData.month, '', yearStr || String(ts.getFullYear()));
      }
      var maintSheet = getMaintSheet();
      var existingMaint = maintSheet.getLastRow() > 1 ? maintSheet.getRange(2, 1, maintSheet.getLastRow()-1, 8).getValues() : [];
      parsedMonths.forEach(function(pm) {
        var alreadyPaid = existingMaint.some(function(row) {
          return normMonth(row[0]) === pm.mStr && row[1].toString().trim() === pm.yStr &&
                 row[2].toString().trim() === flat && (row[4] || '').toString().trim() === 'Paid';
        });
        if (!alreadyPaid) {
          markOrCreateMaintenanceRow(flat, pm.mStr, pm.yStr, 'QR Generated', 'UPI (QR)', 'QR Generated: ' + paymentId + ' (₹' + amt + ')', nowStr);
        }
      });
    }

    return { status: 'success', paymentId: paymentId };
  } catch(e) {
    Logger.log('saveToSheet: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// ============================================================
// ADMIN MANUAL CONFIRM / CANCEL FOR QR GENERATED PAYMENTS
// Automatically logs Monthly Collected Payment into Income tab
// with duplicate protection and clears linked PendingCharges.
// ============================================================
function confirmQrPayment(token, payload) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated. Please login again.' };
    payload = payload || {};
    var paymentId = (payload.paymentId || '').toString().trim();
    var flat = (payload.flat || '').toString().trim();
    var paymentMode = (payload.paymentMode || 'UPI').toString().trim();
    var adminNote = (payload.remark || '').toString().trim();
    var tz = Session.getScriptTimeZone();
    var nowDate = new Date();
    var nowStr = Utilities.formatDate(nowDate, tz, 'dd/MM/yyyy HH:mm:ss');

    var paySheet = getOrCreateSheet(CONFIG.SHEET_PAYMENTS);
    ensureHeaders(paySheet, ['Timestamp','Flat/Shop','Name','Month(s)','Amount','Purpose','Payment ID','Status','Date','Time','Year','MonthsCSV','PendingIDs','ConfirmedAt']);
    var payRowIdx = -1;
    var payRow = null;
    if (paymentId && paySheet.getLastRow() > 1) {
      var cols = Math.max(10, paySheet.getLastColumn());
      var vals = paySheet.getRange(2, 1, paySheet.getLastRow()-1, cols).getValues();
      for (var i = vals.length - 1; i >= 0; i--) {
        if ((vals[i][6] || '').toString().trim() === paymentId) {
          payRowIdx = i + 2;
          payRow = vals[i];
          break;
        }
      }
    }

    if (payRow && (payRow[7] || '').toString().trim().toLowerCase() === 'confirmed') {
      return { status: 'success', message: 'Already confirmed earlier.', alreadyConfirmed: true };
    }

    if (payRow) {
      flat = flat || (payRow[1] || '').toString().trim();
    }
    if (!flat) return { status: 'error', message: 'Flat is required to confirm payment.' };

    var amount = parseFloat(payload.amount || (payRow ? payRow[4] : 0) || CONFIG.MAINTENANCE_RATE);
    var monthLabel = payRow ? fmtCellDate_(payRow[3], tz, 'MMM yyyy') : '';
    var purpose = payRow ? (payRow[5] || 'Maintenance').toString().trim() : 'Maintenance';
    var monthsCsv = (payRow && payRow.length >= 12) ? (payRow[11] || '').toString().trim() : '';
    var yearStr = (payRow && payRow.length >= 11) ? (payRow[10] || '').toString().trim() : '';
    var pendingIdsStr = (payRow && payRow.length >= 13) ? (payRow[12] || '').toString().trim() : '';

    var targetMonths = [];
    if (monthsCsv && (yearStr || payload.year)) {
      var yUse = (yearStr || payload.year).toString().trim();
      monthsCsv.split(',').forEach(function(m) {
        var mm = normMonth(m);
        if (mm) targetMonths.push({ mStr: mm, yStr: yUse });
      });
    }
    if (!targetMonths.length) {
      targetMonths = parseMonthsFromLabel_(monthLabel, payload.month, payload.year);
    }

    // 1. Update KalaResidencyPayments row status -> confirmed
    if (payRowIdx > 0) {
      paySheet.getRange(payRowIdx, 8).setValue('confirmed');
      paySheet.getRange(payRowIdx, 14).setValue(nowStr);
    }

    // 2. Mark all target months in Maintenance sheet as Paid + clear matching PendingCharges
    var maintRemark = 'Confirmed ' + (paymentId ? ('QR ' + paymentId) : 'Manual') + (adminNote ? (' — ' + adminNote) : '');
    targetMonths.forEach(function(tm) {
      markOrCreateMaintenanceRow(flat, tm.mStr, tm.yStr, 'Paid', paymentMode, maintRemark, nowStr);
      clearMatchingMonthPendingCharges_(flat, tm.mStr, tm.yStr, nowStr);
    });

    // 3. Clear any PendingCharges linked to this QR (by IDs or qrIncluded && !adminCleared on this flat)
    var pcSheet = getPendingChargesSheet();
    var pcRows = readPendingChargeRows_();
    var idSet = {};
    if (pendingIdsStr) {
      pendingIdsStr.split(',').forEach(function(id) { if (id.trim()) idSet[id.trim()] = true; });
    }
    pcRows.forEach(function(r) {
      if (r.flatNumber !== flat || r.adminCleared) return;
      if ((pendingIdsStr && idSet[r.id]) || (!pendingIdsStr && r.qrIncluded)) {
        pcSheet.getRange(r.rowIndex, 10, 1, 3).setValues([['Yes', nowStr, 'cleared_by_admin']]);
      }
    });

    // 4. Auto-log ONE Monthly Collected Payment entry into Income tab (duplicate-guarded)
    var incSheet = getOrCreateSheet(CONFIG.SHEET_INCOME);
    ensureHeaders(incSheet, ['ID','Date','Month','Title','Description','Amount','Payment Mode','Receipt URL','Timestamp']);
    var firstM = targetMonths[0] || { mStr: normMonth(new Date().getMonth()+1), yStr: String(new Date().getFullYear()) };
    var entryId = paymentId ? ('INC-QR-' + paymentId) : ('MAINT_' + flat.replace(/\s+/g,'') + '_' + firstM.mStr + '_' + firstM.yStr);
    var dupFound = false;
    if (incSheet.getLastRow() > 1) {
      var ids = incSheet.getRange(2, 1, incSheet.getLastRow()-1, 1).getValues();
      for (var j = 0; j < ids.length; j++) {
        if (ids[j][0].toString().trim() === entryId) { dupFound = true; break; }
      }
    }
    if (!dupFound) {
      var monthDisplay = monthLabel || (MONTHS_FULL_LIST[parseInt(firstM.mStr,10)-1] + ' ' + firstM.yStr);
      var ownerName = resolveFlatDisplayName(flat, getFlatProfilesMap());
      var title = 'Maintenance — ' + flat + (ownerName ? ' (' + ownerName + ')' : '');
      var desc = 'QR Payment Confirmed' + (paymentId ? ' (' + paymentId + ')' : '') +
                 ' | For: ' + monthDisplay +
                 (purpose && purpose !== 'Maintenance' ? ' | ' + purpose : '') +
                 (adminNote ? ' | Note: ' + adminNote : '');
      incSheet.appendRow([
        entryId, nowDate, monthDisplay, title, desc,
        amount, paymentMode, '', nowStr
      ]);
    }

    return { status: 'success', entryId: entryId, confirmedAt: nowStr };
  } catch(e) {
    Logger.log('confirmQrPayment: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

function cancelQrPayment(token, payload) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated.' };
    payload = payload || {};
    var paymentId = (payload.paymentId || '').toString().trim();
    var flat = (payload.flat || '').toString().trim();
    var tz = Session.getScriptTimeZone();
    var nowStr = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');

    var paySheet = getOrCreateSheet(CONFIG.SHEET_PAYMENTS);
    var payRow = null;
    if (paymentId && paySheet.getLastRow() > 1) {
      var cols = Math.max(10, paySheet.getLastColumn());
      var vals = paySheet.getRange(2, 1, paySheet.getLastRow()-1, cols).getValues();
      for (var i = vals.length - 1; i >= 0; i--) {
        if ((vals[i][6] || '').toString().trim() === paymentId) {
          payRow = vals[i];
          flat = flat || (vals[i][1] || '').toString().trim();
          paySheet.getRange(i + 2, 8).setValue('cancelled');
          break;
        }
      }
    }

    if (flat) {
      var monthLabel = payRow ? fmtCellDate_(payRow[3], tz, 'MMM yyyy') : '';
      var monthsCsv = (payRow && payRow.length >= 12) ? (payRow[11] || '').toString().trim() : '';
      var yearStr = (payRow && payRow.length >= 11) ? (payRow[10] || '').toString().trim() : '';
      var targetMonths = [];
      if (monthsCsv && (yearStr || payload.year)) {
        var yUse = (yearStr || payload.year).toString().trim();
        monthsCsv.split(',').forEach(function(m) { var mm = normMonth(m); if (mm) targetMonths.push({ mStr: mm, yStr: yUse }); });
      }
      if (!targetMonths.length) targetMonths = parseMonthsFromLabel_(monthLabel, payload.month, payload.year);

      // Revert Maintenance row from QR Generated -> Pending
      var mSheet = getMaintSheet();
      if (mSheet.getLastRow() > 1) {
        var mVals = mSheet.getRange(2, 1, mSheet.getLastRow()-1, 8).getValues();
        targetMonths.forEach(function(tm) {
          for (var r = 0; r < mVals.length; r++) {
            if (normMonth(mVals[r][0]) === tm.mStr && mVals[r][1].toString().trim() === tm.yStr &&
                mVals[r][2].toString().trim() === flat && (mVals[r][4] || '').toString().trim() === 'QR Generated') {
              mSheet.getRange(r + 2, 5, 1, 4).setValues([['Pending', '', 'QR Cancelled (' + paymentId + ')', nowStr]]);
              mSheet.getRange(r + 2, 1, 1, 8).setBackground('#fef9c3');
            }
          }
        });
      }

      // Revert included_in_qr PendingCharges back to active so they aren't stuck
      var pcSheet = getPendingChargesSheet();
      var pcRows = readPendingChargeRows_();
      var pendingIdsStr = (payRow && payRow.length >= 13) ? (payRow[12] || '').toString().trim() : '';
      var idSet = {};
      if (pendingIdsStr) pendingIdsStr.split(',').forEach(function(id) { if (id.trim()) idSet[id.trim()] = true; });
      pcRows.forEach(function(r) {
        if (r.flatNumber !== flat || r.adminCleared) return;
        if ((pendingIdsStr && idSet[r.id]) || (!pendingIdsStr && r.qrIncluded)) {
          pcSheet.getRange(r.rowIndex, 8, 1, 2).setValues([['No', '']]);
          pcSheet.getRange(r.rowIndex, 12).setValue('active');
        }
      });
    }
    return { status: 'success' };
  } catch(e) {
    Logger.log('cancelQrPayment: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

function bulkConfirmQrPayments(token, items, defaultMode, defaultRemark) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated. Please login again.' };
    if (!items || !items.length) return { status: 'error', message: 'No items selected.' };
    var processed = 0, skipped = 0, errors = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i] || {};
      var res = confirmQrPayment(token, {
        paymentId: it.paymentId || '',
        flat: it.flat || '',
        amount: it.amount || 0,
        month: it.month || '',
        year: it.year || '',
        paymentMode: it.paymentMode || defaultMode || 'UPI',
        remark: (it.remark !== undefined && it.remark !== null && it.remark !== '') ? it.remark : (defaultRemark || 'Bulk Confirmed')
      });
      if (res && res.status === 'success') {
        if (res.alreadyConfirmed) skipped++;
        else processed++;
      } else {
        errors.push((it.flat || it.paymentId || ('#' + (i + 1))) + ': ' + (res && res.message ? res.message : 'Failed'));
      }
    }
    SpreadsheetApp.flush();
    return {
      status: errors.length && processed === 0 ? 'error' : 'success',
      processed: processed,
      skipped: skipped,
      errors: errors,
      message: errors.length ? ('Processed ' + processed + ', Errors: ' + errors.join('; ')) : ('Bulk confirmed ' + processed + ' payment(s)')
    };
  } catch(e) {
    Logger.log('bulkConfirmQrPayments: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

function bulkCancelQrPayments(token, items) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated. Please login again.' };
    if (!items || !items.length) return { status: 'error', message: 'No items selected.' };
    var processed = 0, errors = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i] || {};
      var res = cancelQrPayment(token, {
        paymentId: it.paymentId || '',
        flat: it.flat || '',
        month: it.month || '',
        year: it.year || ''
      });
      if (res && res.status === 'success') {
        processed++;
      } else {
        errors.push((it.flat || it.paymentId || ('#' + (i + 1))) + ': ' + (res && res.message ? res.message : 'Failed'));
      }
    }
    SpreadsheetApp.flush();
    return {
      status: errors.length && processed === 0 ? 'error' : 'success',
      processed: processed,
      errors: errors,
      message: errors.length ? ('Cancelled ' + processed + ', Errors: ' + errors.join('; ')) : ('Bulk cancelled ' + processed + ' QR payment(s)')
    };
  } catch(e) {
    Logger.log('bulkCancelQrPayments: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// ============================================================
// VISITOR TRACKING
// ============================================================
function trackVisitor() {
  try {
    var props = PropertiesService.getScriptProperties();
    var tz    = Session.getScriptTimeZone();
    var now   = new Date();
    var today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
    var hour  = Utilities.formatDate(now, tz, 'HH');
    var ts    = now.getTime();

    props.setProperty('visits_total', (parseInt(props.getProperty('visits_total')||'0')+1).toString());
    var dk = 'visits_day_'+today;
    props.setProperty(dk, (parseInt(props.getProperty(dk)||'0')+1).toString());
    var hk = 'visits_hour_'+today+'_'+hour;
    props.setProperty(hk, (parseInt(props.getProperty(hk)||'0')+1).toString());
    var mk = 'visits_month_'+Utilities.formatDate(now,tz,'yyyy-MM');
    props.setProperty(mk, (parseInt(props.getProperty(mk)||'0')+1).toString());

    var active = JSON.parse(props.getProperty('active_sessions')||'[]');
    active = active.filter(function(t){ return t > ts - 300000; });
    active.push(ts);
    props.setProperty('active_sessions', JSON.stringify(active));
  } catch(e) { Logger.log('trackVisitor: ' + e); }
}

function pingVisitor() {
  try {
    var props  = PropertiesService.getScriptProperties();
    var ts     = new Date().getTime();
    var active = JSON.parse(props.getProperty('active_sessions')||'[]');
    active     = active.filter(function(t){ return t > ts - 300000; });
    active.push(ts);
    props.setProperty('active_sessions', JSON.stringify(active));
    return { status:'ok', active: active.length };
  } catch(e) { return { status:'error' }; }
}

function getVisitorStats() {
  try {
    var props = PropertiesService.getScriptProperties();
    var tz    = Session.getScriptTimeZone();
    var now   = new Date();
    var today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
    var month = Utilities.formatDate(now, tz, 'yyyy-MM');
    var ts    = now.getTime();

    var active = JSON.parse(props.getProperty('active_sessions')||'[]');
    active = active.filter(function(t){ return t > ts - 300000; });
    props.setProperty('active_sessions', JSON.stringify(active));

    var hourly = [];
    for (var h = 0; h < 24; h++) {
      var hh = h < 10 ? '0'+h : ''+h;
      hourly.push({ hour: hh+':00', count: parseInt(props.getProperty('visits_hour_'+today+'_'+hh)||'0') });
    }
    var daily = [];
    for (var d = 6; d >= 0; d--) {
      var dt   = new Date(ts - d*86400000);
      var dStr = Utilities.formatDate(dt, tz, 'yyyy-MM-dd');
      var dLbl = Utilities.formatDate(dt, tz, 'dd MMM');
      daily.push({ date: dLbl, count: parseInt(props.getProperty('visits_day_'+dStr)||'0') });
    }
    return {
      status      : 'success',
      activeNow   : active.length,
      todayTotal  : parseInt(props.getProperty('visits_day_'+today)||'0'),
      monthTotal  : parseInt(props.getProperty('visits_month_'+month)||'0'),
      allTimeTotal: parseInt(props.getProperty('visits_total')||'0'),
      hourly      : hourly,
      daily       : daily,
      lastUpdated : Utilities.formatDate(now, tz, 'dd/MM/yyyy HH:mm:ss')
    };
  } catch(e) {
    Logger.log('getVisitorStats: ' + e);
    return { status:'error' };
  }
}

function resetVisitorStats() {
  try {
    var props = PropertiesService.getScriptProperties();
    var all   = props.getProperties();
    Object.keys(all).forEach(function(k){
      if (k.indexOf('visits_') === 0 || k === 'active_sessions') props.deleteProperty(k);
    });
    return { status:'success' };
  } catch(e) { return { status:'error', message:e.toString() }; }
}

// ============================================================
// FINANCE SECURITY SYSTEM
// ============================================================
function generateFinanceCode(params) {
  try {
    var sheet = getOrCreateSheet(FS.SHEET_CODES);
    ensureHeaders(sheet, ['Code','ForName','ForMobile','DurationMin','OneTimeUse','CreatedAt','ExpiresAt','Used','UsedBy','UsedAt']);
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var code  = '';
    for (var i = 0; i < 6; i++) code += chars.charAt(Math.floor(Math.random()*chars.length));
    var now    = new Date();
    var tz     = Session.getScriptTimeZone();
    var expiry = new Date(now.getTime() + parseInt(params.duration||5)*60000);
    sheet.appendRow([
      code, params.name||'', params.mobile||'', parseInt(params.duration||5),
      params.oneTime ? 'YES':'NO',
      Utilities.formatDate(now,    tz, 'dd/MM/yyyy HH:mm:ss'),
      Utilities.formatDate(expiry, tz, 'dd/MM/yyyy HH:mm:ss'),
      'NO','',''
    ]);
    return { status:'success', code:code, durationMin:parseInt(params.duration||5) };
  } catch(e) {
    Logger.log('generateFinanceCode: ' + e);
    return { status:'error', message:e.toString() };
  }
}

function verifyFinanceCode(params) {
  try {
    var code  = (params.code||'').toString().trim().toUpperCase();
    var sheet = getOrCreateSheet(FS.SHEET_CODES);
    ensureHeaders(sheet, ['Code','ForName','ForMobile','DurationMin','OneTimeUse','CreatedAt','ExpiresAt','Used','UsedBy','UsedAt']);
    if (sheet.getLastRow() <= 1) return { status:'error', message:'No codes found. Contact admin.' };

    var hdrs = sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0];
    var data = sheet.getRange(2,1,sheet.getLastRow()-1,sheet.getLastColumn()).getValues();
    var ci   = hdrs.indexOf('Code');
    var oti  = hdrs.indexOf('OneTimeUse');
    var ui   = hdrs.indexOf('Used');
    var ei   = hdrs.indexOf('ExpiresAt');
    var di   = hdrs.indexOf('DurationMin');
    var mi   = hdrs.indexOf('ForMobile');
    var ubi  = hdrs.indexOf('UsedBy');
    var uai  = hdrs.indexOf('UsedAt');
    var tz   = Session.getScriptTimeZone();

    for (var i = 0; i < data.length; i++) {
      var row = data[i];
      if (row[ci].toString().toUpperCase() !== code) continue;

      if (row[oti]==='YES' && row[ui]==='YES') return { status:'error', message:'Code already used.' };

      var expVal = row[ei];
      var expDate;
      if (expVal instanceof Date) { expDate = expVal; }
      else {
        var parts = expVal.toString().split(' ');
        var dp    = parts[0].split('/');
        expDate   = new Date(dp[2]+'-'+dp[1]+'-'+dp[0]+'T'+(parts[1]||'00:00:00'));
      }
      if (new Date() > expDate) return { status:'error', message:'Code expired. Please request new access.' };

      var forMob = (row[mi]||'').toString().replace(/\D/g,'');
      var reqMob = (params.mobile||'').replace(/\D/g,'');
      if (forMob && reqMob && forMob !== reqMob) return { status:'error', message:'Code linked to different mobile.' };

      if (row[oti]==='YES') {
        sheet.getRange(i+2, ui+1).setValue('YES');
        sheet.getRange(i+2, ubi+1).setValue(params.name||params.mobile||'');
        sheet.getRange(i+2, uai+1).setValue(Utilities.formatDate(new Date(),tz,'dd/MM/yyyy HH:mm:ss'));
      }
      var dur = parseInt(row[di])||5;
      return { status:'success', durationMin:dur, durationMs:dur*60000 };
    }
    return { status:'error', message:'Invalid code. Check and try again.' };
  } catch(e) {
    Logger.log('verifyFinanceCode: ' + e);
    return { status:'error', message:e.toString() };
  }
}

function logFinanceRequest(data) {
  try {
    var sheet = getOrCreateSheet(FS.SHEET_REQUESTS);
    ensureHeaders(sheet, ['RequestTime','Name','Mobile','Flat','Status']);
    sheet.appendRow([data.requestTime||new Date().toString(), data.name||'', data.mobile||'', data.flat||'', 'Pending']);
    return { status:'success' };
  } catch(e) { return { status:'error' }; }
}

function logFinanceSession(data) {
  try {
    var sheet = getOrCreateSheet(FS.SHEET_SESSIONS);
    ensureHeaders(sheet, ['Name','Mobile','Flat','Code','Action','SessionStart','SessionEnd','DurationUsed','Timestamp']);
    var tz = Session.getScriptTimeZone();
    sheet.appendRow([
      data.name||'', data.mobile||'', data.flat||'', data.code||'',
      data.action||'', data.sessionStart||'', data.sessionEnd||'', data.durationUsed||'',
      Utilities.formatDate(new Date(),tz,'dd/MM/yyyy HH:mm:ss')
    ]);
    return { status:'success' };
  } catch(e) { return { status:'error' }; }
}

function logReceiptDownload(data) {
  try {
    var sheet = getOrCreateSheet(FS.SHEET_DOWNLOADS);
    ensureHeaders(sheet, ['UserName','Mobile','Flat','ReceiptName','ReceiptURL','DownloadTime']);
    sheet.appendRow([data.userName||'', data.mobile||'', data.flat||'', data.receiptName||'', data.receiptUrl||'', data.downloadAt||new Date().toString()]);
    return { status:'success' };
  } catch(e) { return { status:'error' }; }
}

function getFinanceSecurityLogs(tabType) {
  try {
    var reqSheet = getOrCreateSheet(FS.SHEET_REQUESTS);
    var sesSheet = getOrCreateSheet(FS.SHEET_SESSIONS);
    var dlSheet  = getOrCreateSheet(FS.SHEET_DOWNLOADS);
    var cdSheet  = getOrCreateSheet(FS.SHEET_CODES);
    var tz       = Session.getScriptTimeZone();

    var pending=0, active=0, expired=0;
    if (reqSheet.getLastRow() > 1) {
      var statuses = reqSheet.getRange(2,5,reqSheet.getLastRow()-1,1).getValues();
      for (var i=0;i<statuses.length;i++) if ((statuses[i][0]||'').toString().toLowerCase()==='pending') pending++;
    }
    if (sesSheet.getLastRow() > 1) {
      var acts = sesSheet.getRange(2,5,sesSheet.getLastRow()-1,1).getValues();
      for (var j=0;j<acts.length;j++) {
        var a=(acts[j][0]||'').toString().toLowerCase();
        if (a==='start') active++;
        if (a==='expire') expired++;
      }
    }

    var data = [];

    if (tabType==='requests' && reqSheet.getLastRow()>1) {
      var rr=reqSheet.getRange(2,1,reqSheet.getLastRow()-1,5).getValues();
      for (var k=rr.length-1;k>=Math.max(0,rr.length-30);k--) {
        data.push({Time:(rr[k][0] instanceof Date ? Utilities.formatDate(rr[k][0],tz,'dd/MM/yy HH:mm') : (rr[k][0]||'').toString()),Name:rr[k][1]||'',Mobile:rr[k][2]||'',Flat:rr[k][3]||''});
      }

    } else if (tabType==='sessions' && sesSheet.getLastRow()>1) {
      var sr=sesSheet.getRange(2,1,sesSheet.getLastRow()-1,9).getValues();
      for (var l=sr.length-1;l>=Math.max(0,sr.length-30);l--) {
        data.push({Name:sr[l][0]||'',Mobile:sr[l][1]||'',Code:sr[l][3]||'',Start:sr[l][5]||'',End:sr[l][6]||'',Duration:sr[l][7]||''});
      }

    } else if (tabType==='downloads' && dlSheet.getLastRow()>1) {
      var dr=dlSheet.getRange(2,1,dlSheet.getLastRow()-1,6).getValues();
      for (var m=dr.length-1;m>=Math.max(0,dr.length-30);m--) {
        data.push({User:dr[m][0]||'',Mobile:dr[m][1]||'',Receipt:dr[m][3]||'',Time:dr[m][5]||''});
      }

    } else if (tabType==='codes') {
      // Read all codes — even if sheet is empty, return empty array (not error)
      if (cdSheet.getLastRow() > 1) {
        var cr = cdSheet.getRange(2,1,cdSheet.getLastRow()-1,10).getValues();
        for (var n=cr.length-1; n>=0; n--) {
          var row   = cr[n];
          var code  = (row[0]||'').toString().trim();
          if (!code) continue;
          var forName  = (row[1]||'').toString().trim();
          var forMob   = (row[2]||'').toString().trim();
          var dur      = (row[3]||5).toString();
          var oneTime  = (row[4]||'YES').toString();
          var createdAt= row[5] instanceof Date ? Utilities.formatDate(row[5],tz,'dd/MM/yy HH:mm') : (row[5]||'').toString();
          var expiresAt= row[6] instanceof Date ? Utilities.formatDate(row[6],tz,'dd/MM/yy HH:mm') : (row[6]||'').toString();
          var used     = (row[7]||'NO').toString();
          var usedBy   = (row[8]||'').toString();
          data.push({
            Code    : code,
            For     : forName || forMob || '—',
            Mobile  : forMob  || '—',
            Duration: dur + ' min',
            OneTime : oneTime,
            Created : createdAt,
            Expires : expiresAt,
            Used    : used,
            UsedBy  : usedBy || '—'
          });
        }
      }
    }

    return { status:'success', pending:pending, active:active, expired:expired, data:data };
  } catch(e) {
    Logger.log('getFinanceSecurityLogs ERROR: ' + e);
    return { status:'error', pending:0, active:0, expired:0, data:[], message: e.toString() };
  }
}

// ============================================================
// LIVE FINANCE SESSION — Admin Notifications
// ============================================================

/**
 * registerLiveFinanceSession(data)
 * Called from index.html when user enters Finance tab.
 * Stores session info in PropertiesService for admin polling.
 */
function registerLiveFinanceSession(data) {
  try {
    var props = PropertiesService.getScriptProperties();
    var sessions = JSON.parse(props.getProperty('live_finance_sessions') || '[]');
    var now = new Date().getTime();
    // Remove expired sessions
    sessions = sessions.filter(function(s) { return s.expireAt && s.expireAt > now; });
    // Add/update this session
    var idx = sessions.findIndex(function(s) { return s.code === data.code; });
    var entry = {
      name     : data.name     || '',
      mobile   : data.mobile   || '',
      flat     : data.flat     || '',
      code     : data.code     || '',
      duration : data.duration || 5,
      enteredAt: data.enteredAt|| '',
      expireAt : data.expireAt || (now + (data.duration||5)*60000)
    };
    if (idx >= 0) sessions[idx] = entry;
    else sessions.push(entry);
    props.setProperty('live_finance_sessions', JSON.stringify(sessions));
    return { status: 'success' };
  } catch(e) {
    Logger.log('registerLiveFinanceSession: ' + e);
    return { status: 'error' };
  }
}

/**
 * getLiveFinanceSessions()
 * Admin panel polls this every 15s to show live notification banner.
 */
function getLiveFinanceSessions() {
  try {
    var props    = PropertiesService.getScriptProperties();
    var sessions = JSON.parse(props.getProperty('live_finance_sessions') || '[]');
    var now      = new Date().getTime();
    // Filter out expired
    var active   = sessions.filter(function(s) { return s.expireAt && s.expireAt > now; });
    // Save cleaned list back
    props.setProperty('live_finance_sessions', JSON.stringify(active));
    return { status: 'success', sessions: active };
  } catch(e) {
    Logger.log('getLiveFinanceSessions: ' + e);
    return { status: 'success', sessions: [] };
  }
}

/**
 * deactivateFinanceCode(code)
 * Admin manually deactivates an unused code.
 */
function deactivateFinanceCode(code) {
  try {
    var sheet = getOrCreateSheet(FS.SHEET_CODES);
    if (sheet.getLastRow() <= 1) return { status: 'error', message: 'No codes found' };
    var vals = sheet.getRange(2, 1, sheet.getLastRow()-1, sheet.getLastColumn()).getValues();
    var hdrs = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var ci   = hdrs.indexOf('Code');
    var ui   = hdrs.indexOf('Used');
    var uai  = hdrs.indexOf('UsedAt');
    var tz   = Session.getScriptTimeZone();
    var now  = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');

    for (var i = 0; i < vals.length; i++) {
      if (vals[i][ci].toString().trim().toUpperCase() === code.toString().trim().toUpperCase()) {
        sheet.getRange(i+2, ui+1).setValue('DEACTIVATED');
        sheet.getRange(i+2, uai+1).setValue('Admin — ' + now);
        // Grey out the row
        sheet.getRange(i+2, 1, 1, sheet.getLastColumn()).setBackground('#F1F5F9').setFontColor('#94A3B8');
        return { status: 'success' };
      }
    }
    return { status: 'error', message: 'Code not found' };
  } catch(e) {
    Logger.log('deactivateFinanceCode: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

// ============================================================
// NOTICES (Society Notice Board — Auto Notice No & Auto Date)
// Sheet columns: ID | NoticeNo | Date | Title | Subtitle | Message | IssuedBy | CreatedAt
// ============================================================
function getNoticesSheet() {
  var sheet = getOrCreateSheet('Notices');
  ensureHeaders(sheet, ['ID','NoticeNo','Date','Title','Subtitle','Message','IssuedBy','CreatedAt']);
  return sheet;
}

function getNoticesData() {
  try {
    var sheet = getNoticesSheet();
    var tz = Session.getScriptTimeZone();
    var now = new Date();
    var yr = Utilities.formatDate(now, tz, 'yyyy');
    var todayStr = Utilities.formatDate(now, tz, 'dd MMM yyyy');
    var list = [];
    var maxSeq = 0;

    if (sheet.getLastRow() > 1) {
      var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 8).getValues();
      vals.forEach(function(r) {
        if (!r[0] && !r[3]) return;
        var nNo = (r[1] || '').toString().trim();
        var m = nNo.match(/(\d+)\s*$/);
        if (m) maxSeq = Math.max(maxSeq, parseInt(m[1], 10));
        list.push({
          id        : (r[0] || '').toString(),
          noticeNo  : nNo,
          date      : fmtCellDate_(r[2], tz, 'dd MMM yyyy'),
          title     : (r[3] || '').toString(),
          subtitle  : (r[4] || '').toString(),
          message   : (r[5] || '').toString(),
          issuedBy  : (r[6] || '').toString(),
          createdAt : fmtCellDate_(r[7], tz, 'dd/MM/yyyy HH:mm:ss')
        });
      });
    }
    list.reverse();
    var nextNum = ('000' + (maxSeq + 1)).slice(-3);
    return {
      status: 'success',
      nextNoticeNo: 'KR/' + yr + '/' + nextNum,
      todayDate: todayStr,
      data: list
    };
  } catch(e) {
    Logger.log('getNoticesData: ' + e);
    return { status: 'error', data: [], nextNoticeNo: 'KR/' + new Date().getFullYear() + '/001', todayDate: '', message: e.toString() };
  }
}

function saveNoticeEntry(token, payload) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated. Please login again.' };
    payload = payload || {};
    var title = (payload.title || '').toString().trim();
    var message = (payload.message || '').toString().trim();
    if (!title || !message) return { status: 'error', message: 'Title and Message are required.' };

    var sheet = getNoticesSheet();
    var tz = Session.getScriptTimeZone();
    var nowStr = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    var id = 'NOT-' + new Date().getTime();
    var noticeNo = (payload.noticeNo || '').toString().trim();
    var nDate = (payload.date || Utilities.formatDate(new Date(), tz, 'dd MMM yyyy')).toString().trim();
    var subtitle = (payload.subtitle || '').toString().trim();
    var issuedBy = (payload.issuedBy || 'KALA RESIDENCY MANAGEMENT COMMITTEE').toString().trim();

    // Update if same noticeNo exists? Always append new unless editId given so history stays intact
    sheet.appendRow([id, noticeNo, nDate, title, subtitle, message, issuedBy, nowStr]);
    return { status: 'success', id: id };
  } catch(e) {
    Logger.log('saveNoticeEntry: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

function deleteNoticeEntry(token, id) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated.' };
    var sheet = getNoticesSheet();
    if (sheet.getLastRow() > 1) {
      var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
      for (var i = 0; i < vals.length; i++) {
        if (vals[i][0].toString().trim() === (id || '').toString().trim()) {
          sheet.deleteRow(i + 2);
          return { status: 'success' };
        }
      }
    }
    return { status: 'error', message: 'Notice not found.' };
  } catch(e) {
    return { status: 'error', message: e.toString() };
  }
}

// ============================================================
// RESIDENT APP FIRST-RUN PROFILE AUTO-SYNC & NOTIFICATIONS
// ============================================================
function registerResidentAppProfile(payload) {
  try {
    payload = payload || {};
    var flat = (payload.flat || '').toString().trim();
    var occupancy = (payload.occupancyType || 'Owner').toString().trim();
    var isTenant = (occupancy.toLowerCase() === 'tenant' || !!payload.tenantPresent);

    var ownerName = (payload.ownerName || (!isTenant ? payload.name : '') || '').toString().trim();
    var ownerMobile = (payload.ownerMobile || (!isTenant ? payload.mobile : '') || '').toString().replace(/\D/g, '').slice(-10);
    var tenantName = isTenant ? (payload.tenantName || payload.name || '').toString().trim() : '';
    var tenantMobile = isTenant ? (payload.tenantMobile || payload.mobile || '').toString().replace(/\D/g, '').slice(-10) : '';

    var activeName = isTenant ? tenantName : ownerName;
    var activeMobile = isTenant ? (tenantMobile || ownerMobile) : ownerMobile;

    if (!flat) return { status: 'error', message: 'Flat / Shop selection is required.' };
    if (!ownerName) return { status: 'error', message: 'Owner Name is required.' };
    if (!activeMobile || activeMobile.length < 10) return { status: 'error', message: 'Valid 10-digit mobile number is required.' };
    if (isTenant && !tenantName) return { status: 'error', message: 'Tenant Full Name is required.' };

    var profMap = getFlatProfilesMap();
    var existing = profMap[flat] || {};

    var profilePayload = {
      flat: flat,
      ownerName: ownerName || existing.ownerName || FLAT_NAMES_MAP[flat] || '',
      ownerMobile: ownerMobile || existing.ownerMobile || '',
      tenantPresent: isTenant,
      tenantName: tenantName,
      tenantMobile: tenantMobile,
      email: (payload.email || existing.email || '').toString().trim(),
      aadhaarFrontFile: payload.aadhaarFrontFile || null,
      aadhaarBackFile: payload.aadhaarBackFile || null,
      aadhaarFrontUrl: payload.aadhaarFrontUrl !== undefined ? payload.aadhaarFrontUrl : (existing.aadhaarFrontUrl || ''),
      aadhaarBackUrl: payload.aadhaarBackUrl !== undefined ? payload.aadhaarBackUrl : (existing.aadhaarBackUrl || ''),
      familyMembers: Array.isArray(payload.familyMembers) ? payload.familyMembers : (existing.familyMembers || []),
      appSource: (payload.appSource || 'Resident App').toString().trim(),
      registeredMobile: activeMobile
    };

    var saved = saveFlatProfile(profilePayload);
    if (!saved || saved.status !== 'success') return saved || { status: 'error', message: 'Save failed.' };

    var regSheet = getOrCreateSheet('AppRegistrations');
    ensureHeaders(regSheet, ['Flat','Name','Mobile','Occupancy','AppSource','FirstRegisteredAt','LastSyncedAt']);
    var tz = Session.getScriptTimeZone();
    var nowStr = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    var updated = false;
    if (regSheet.getLastRow() > 1) {
      var rVals = regSheet.getRange(2, 1, regSheet.getLastRow()-1, 3).getValues();
      for (var i = 0; i < rVals.length; i++) {
        if (rVals[i][0].toString().trim() === flat && rVals[i][2].toString().trim() === activeMobile) {
          regSheet.getRange(i + 2, 2, 1, 4).setValues([[activeName, activeMobile, isTenant ? 'Tenant' : 'Owner', profilePayload.appSource]]);
          regSheet.getRange(i + 2, 7).setValue(nowStr);
          updated = true;
          break;
        }
      }
    }
    if (!updated) {
      regSheet.appendRow([flat, activeName, activeMobile, isTenant ? 'Tenant' : 'Owner', profilePayload.appSource, nowStr, nowStr]);
    }

    return {
      status: 'success',
      profile: {
        flat: flat,
        name: activeName,
        mobile: activeMobile,
        ownerName: profilePayload.ownerName,
        ownerMobile: profilePayload.ownerMobile,
        tenantName: tenantName,
        tenantMobile: tenantMobile,
        occupancyType: isTenant ? 'Tenant' : 'Owner',
        email: profilePayload.email,
        aadhaarFrontUrl: saved.aadhaarFrontUrl || '',
        aadhaarBackUrl: saved.aadhaarBackUrl || '',
        familyMembers: saved.familyMembers || []
      }
    };
  } catch(e) {
    Logger.log('registerResidentAppProfile: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

function getNotificationsSheet_() {
  var sheet = getOrCreateSheet('Notifications');
  ensureHeaders(sheet, ['ID','Flat','TargetMobile','TargetName','Title','Message','Amount','MonthLabel','Channel','Status','CreatedAt','ReadAt']);
  return sheet;
}

function sendMaintenanceNotification(token, payload) {
  try {
    if (!isAdminAuthed_(token)) return { status: 'error', message: 'Not authenticated.' };
    payload = payload || {};
    var flat = (payload.flat || '').toString().trim();
    if (!flat) return { status: 'error', message: 'Flat is required.' };

    var profMap = getFlatProfilesMap();
    var p = profMap[flat] || {};
    var targetMobile = (payload.mobile || p.registeredMobile || (p.tenantPresent ? p.tenantMobile : p.ownerMobile) || p.ownerMobile || p.tenantMobile || '').toString().replace(/\D/g, '').slice(-10);
    var targetName = (payload.name || (p.tenantPresent && p.tenantName ? p.tenantName : p.ownerName) || FLAT_NAMES_MAP[flat] || flat).toString().trim();
    var amount = parseFloat(payload.amount || 0);
    var monthLabel = (payload.monthLabel || '').toString().trim();
    var title = (payload.title || ('Maintenance Due Reminder — ' + flat)).toString().trim();
    var msg = (payload.message || ('Namaste ' + targetName + ' (' + flat + '), aapka ' + (monthLabel ? monthLabel + ' ka ' : '') + 'maintenance ₹' + amount.toLocaleString('en-IN') + ' pending hai. Kripya Kala Residency App se UPI QR generate karke pay karein.')).toString().trim();

    var sheet = getNotificationsSheet_();
    var tz = Session.getScriptTimeZone();
    var nowStr = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    var id = 'NTF-' + new Date().getTime() + '-' + Math.floor(Math.random() * 900 + 100);

    sheet.appendRow([
      id, flat, targetMobile, targetName, title, msg,
      amount, monthLabel, 'AppNotification', 'unread', nowStr, ''
    ]);

    var emailed = false;
    if (p.email && p.email.indexOf('@') > 0) {
      try {
        MailApp.sendEmail(p.email, '🔔 ' + title, msg + '\n\n— Kala Residency Society Management');
        emailed = true;
      } catch(mailErr) {}
    }

    return {
      status: 'success',
      id: id,
      flat: flat,
      targetMobile: targetMobile,
      targetName: targetName,
      emailed: emailed,
      hasRegisteredMobile: !!targetMobile
    };
  } catch(e) {
    Logger.log('sendMaintenanceNotification: ' + e);
    return { status: 'error', message: e.toString() };
  }
}

function getResidentNotifications(flat, mobile) {
  try {
    flat = (flat || '').toString().trim();
    mobile = (mobile || '').toString().replace(/\D/g, '').slice(-10);
    if (!flat && !mobile) return { status: 'success', notifications: [], unreadCount: 0 };

    var sheet = getNotificationsSheet_();
    if (sheet.getLastRow() <= 1) return { status: 'success', notifications: [], unreadCount: 0 };

    var tz = Session.getScriptTimeZone();
    var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 12).getValues();
    var list = [];
    for (var i = vals.length - 1; i >= 0; i--) {
      var r = vals[i];
      var rFlat = (r[1] || '').toString().trim();
      var rMob  = (r[2] || '').toString().replace(/\D/g, '').slice(-10);
      var matchFlat = flat && rFlat === flat;
      var matchMob  = mobile && rMob && rMob === mobile;
      if (!matchFlat && !matchMob) continue;
      list.push({
        id: (r[0] || '').toString().trim(),
        flat: rFlat,
        targetMobile: rMob,
        targetName: (r[3] || '').toString().trim(),
        title: (r[4] || '').toString().trim(),
        message: (r[5] || '').toString().trim(),
        amount: parseFloat(r[6] || 0),
        monthLabel: (r[7] || '').toString().trim(),
        status: (r[9] || 'unread').toString().trim(),
        createdAt: fmtCellDate_(r[10], tz, 'dd/MM/yyyy HH:mm:ss')
      });
      if (list.length >= 20) break;
    }
    var unread = list.filter(function(n) { return n.status !== 'read'; }).length;
    return { status: 'success', notifications: list, unreadCount: unread };
  } catch(e) {
    Logger.log('getResidentNotifications: ' + e);
    return { status: 'error', notifications: [], unreadCount: 0, message: e.toString() };
  }
}

function markNotificationRead(notifId, flat) {
  try {
    notifId = (notifId || '').toString().trim();
    flat = (flat || '').toString().trim();
    var sheet = getNotificationsSheet_();
    if (sheet.getLastRow() <= 1) return { status: 'success' };
    var tz = Session.getScriptTimeZone();
    var nowStr = Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy HH:mm:ss');
    var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
    for (var i = 0; i < vals.length; i++) {
      var rId = (vals[i][0] || '').toString().trim();
      var rFlat = (vals[i][1] || '').toString().trim();
      if ((notifId && rId === notifId) || (!notifId && flat && rFlat === flat)) {
        sheet.getRange(i + 2, 10).setValue('read');
        sheet.getRange(i + 2, 12).setValue(nowStr);
      }
    }
    return { status: 'success' };
  } catch(e) {
    return { status: 'error', message: e.toString() };
  }
}

// ============================================================
// HELPERS
// ============================================================
function getOrCreateSheet(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

function ensureHeaders(sheet, headers) {
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1,1,1,headers.length)
      .setValues([headers])
      .setFontWeight('bold')
      .setBackground('#4338CA')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }
}

function getDriveFolder(name, parent) {
  var it = parent ? parent.getFoldersByName(name) : DriveApp.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parent ? parent.createFolder(name) : DriveApp.createFolder(name);
}
/**
 * @file png.js - 無失真壓縮：PNG 的壓縮與解壓縮
 *
 * 壓縮的步驟：
 *   1. 預測      用左邊、上面的像素猜，只存「實際值減猜測值」，讓數字變小而且集中
 *   2. LZ77      前面出現過的內容，改記「往回幾格、抄幾個」
 *   3. 霍夫曼    常出現的數字用短代碼
 * 三個步驟都可以完全倒回來，所以解壓縮後每個像素都和原圖相同。
 * 步驟 2 與步驟 3 合起來叫 Deflate，ZIP 檔也使用同樣的方法。
 *
 * 對外只有兩個函式：encodePng（壓縮）與 decodePng（解壓縮）。
 * 解開 Deflate 的 inflate 也會被 image-file.js 用來讀取 TIFF。
 */

/* ---------- 標準規定的數值與表格 ---------- */

/** 每個 PNG 檔開頭固定的 8 個 byte。 */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 色彩類型：灰階，每個像素 1 個數字。 */
const PNG_GRAY = 0;

/** 色彩類型：彩色，每個像素 3 個數字。 */
const PNG_COLOR = 2;

/** 色彩類型：調色盤，每個像素存一個顏色編號。 */
const PNG_PALETTE = 3;

/** 色彩類型：灰階加透明度，每個像素 2 個數字。 */
const PNG_GRAY_ALPHA = 4;

/** 色彩類型：彩色加透明度，每個像素 4 個數字。 */
const PNG_COLOR_ALPHA = 6;

/** LZ77 最多可以往回找多遠。 */
const WINDOW_SIZE = 32768;

/** LZ77 一次最少抄幾個。 */
const SHORTEST_MATCH = 3;

/** LZ77 一次最多抄幾個。 */
const LONGEST_MATCH = 258;

/** 每個位置最多比較幾個候選。越多越容易找到長的重複；照片的重複很少，所以差別不大。 */
const SEARCH_LIMIT = 64;

/** 重複的內容少於這個長度時，記錄「往回幾格、抄幾個」反而比直接存更花空間。 */
const WORTHWHILE_MATCH = 6;

/** 每一段最多放幾個項目。每一段都有自己的霍夫曼表，比較能配合圖片各處的特性。 */
const ITEMS_PER_BLOCK = 20000;

/** 特殊符號：這一段結束。0 到 255 是一般的 byte，257 以後代表抄寫的長度。 */
const END_OF_DATA = 256;

/** 長度符號 257 到 285：每個符號代表的最短長度。 */
const LENGTH_BASES = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258
];

/** 長度符號 257 到 285：後面還要多讀幾個位元，才知道確切的長度。 */
const LENGTH_EXTRA_BITS = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0
];

/** 距離符號 0 到 29：每個符號代表的最短距離。 */
const DISTANCE_BASES = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769,
  1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577
];

/** 距離符號 0 到 29：後面還要多讀幾個位元，才知道確切的距離。 */
const DISTANCE_EXTRA_BITS = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8,
  9, 9, 10, 10, 11, 11, 12, 12, 13, 13
];

/** 存放「代碼長度的代碼」時，標準規定的順序。 */
const LENGTH_CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** CRC32 的查詢表，網頁打開時只計算一次。 */
const CRC_TABLE = createCrcTable();

/* ---------- 壓縮：主流程 ---------- */

/**
 * 壓縮一張圖片。
 * @param {Object} image - 圖片，格式見 createImage
 * @returns {Object} { bytes: 檔案內容, report: 每個步驟的統計 }
 */
function encodePng(image) {
  // 灰階圖每個像素只存 1 個值，彩色圖存 3 個，有透明度時存 4 個
  let colorType = PNG_COLOR;
  let channels = 3;
  if (image.hasAlpha) {
    colorType = PNG_COLOR_ALPHA;
    channels = 4;
  } else if (image.isGray) {
    colorType = PNG_GRAY;
    channels = 1;
  }

  // 步驟 1：預測
  const samples = takeChannels(image, channels);
  const filtered = filterRows(samples, image.width * channels, image.height, channels);

  // 步驟 2、3：LZ77 與霍夫曼編碼
  const packed = deflate(filtered.bytes);

  const header = numberToBytes(image.width, 4).concat(
    numberToBytes(image.height, 4),
    [8, colorType, 0, 0, 0] // 每個值 8 位元，後面三個 0 是標準唯一的選項
  );
  return {
    bytes: joinBytes([
      PNG_SIGNATURE,
      pngChunk("IHDR", header),
      pngChunk("IDAT", packed.bytes),
      pngChunk("IEND", [])
    ]),
    report: {
      planeCount: channels,
      sampleCount: samples.length,
      smallPercent: filtered.smallPercent,
      matchCount: packed.matchCount,
      copiedPercent: packed.copiedCount / filtered.bytes.length * 100
    }
  };
}

/**
 * 從 RGBA 像素中，只取出需要的值。
 * @param {Object} image - 圖片
 * @param {number} channels - 每個像素取幾個值：1 灰階、3 彩色、4 含透明度
 * @returns {Uint8Array} 依序排列的值
 */
function takeChannels(image, channels) {
  const pixelCount = image.width * image.height;
  const samples = new Uint8Array(pixelCount * channels);
  for (let i = 0; i < pixelCount; i = i + 1) {
    for (let c = 0; c < channels; c = c + 1) {
      samples[i * channels + c] = image.data[i * 4 + c];
    }
  }
  return samples;
}

/* ---------- 步驟 1：預測 ---------- */

/**
 * 對每一列嘗試 5 種預測方法，選出差值最小的一種。
 * @param {Uint8Array} samples - 所有像素的值
 * @param {number} rowSize - 一列有幾個值
 * @param {number} rowCount - 一共有幾列
 * @param {number} channels - 每個像素有幾個值
 * @returns {Object} { bytes: 預測後的資料, smallPercent: 差值落在正負 8 以內的比例 }
 */
function filterRows(samples, rowSize, rowCount, channels) {
  // 每一列前面多存 1 個 byte，記錄使用哪一種方法
  const bytes = new Uint8Array((rowSize + 1) * rowCount);
  let smallCount = 0;

  for (let y = 0; y < rowCount; y = y + 1) {
    let bestMethod = 0;
    let bestCost = Infinity;
    let bestRow = null;
    for (let method = 0; method <= 4; method = method + 1) {
      const row = predictRow(samples, y * rowSize, rowSize, y > 0, channels, method);
      const cost = measureRow(row);
      if (cost < bestCost) {
        bestCost = cost;
        bestMethod = method;
        bestRow = row;
      }
    }

    const start = y * (rowSize + 1);
    bytes[start] = bestMethod;
    bytes.set(bestRow, start + 1);
    for (let x = 0; x < rowSize; x = x + 1) {
      if (bestRow[x] <= 8 || bestRow[x] >= 248) { // 248 到 255 代表 -8 到 -1
        smallCount = smallCount + 1;
      }
    }
  }
  return { bytes: bytes, smallPercent: smallCount / samples.length * 100 };
}

/**
 * 用指定的方法預測一列，算出「實際值減猜測值」。
 * 結果存成 byte，負數會自動加上 256，解壓縮時用同樣的方式加回來就能還原。
 * @param {Uint8Array} samples - 所有像素的值
 * @param {number} start - 這一列從第幾個值開始
 * @param {number} rowSize - 一列有幾個值
 * @param {boolean} hasAbove - 上面有沒有另一列
 * @param {number} channels - 每個像素有幾個值
 * @param {number} method - 預測方法，0 到 4
 * @returns {Uint8Array} 差值
 */
function predictRow(samples, start, rowSize, hasAbove, channels, method) {
  const row = new Uint8Array(rowSize);
  for (let x = 0; x < rowSize; x = x + 1) {
    let left = 0;
    let above = 0;
    let corner = 0;
    if (x >= channels) {
      left = samples[start + x - channels];
    }
    if (hasAbove) {
      above = samples[start + x - rowSize];
    }
    if (x >= channels && hasAbove) {
      corner = samples[start + x - rowSize - channels];
    }
    row[x] = samples[start + x] - guessValue(method, left, above, corner);
  }
  return row;
}

/**
 * 用鄰居猜測一個值。壓縮與解壓縮都使用這個函式。
 * @param {number} method - 0 不猜、1 左邊、2 上面、3 左邊與上面的平均、4 Paeth
 * @param {number} left - 左邊的值
 * @param {number} above - 上面的值
 * @param {number} corner - 左上角的值
 * @returns {number} 猜測的值
 */
function guessValue(method, left, above, corner) {
  if (method === 1) {
    return left;
  }
  if (method === 2) {
    return above;
  }
  if (method === 3) {
    return Math.floor((left + above) / 2);
  }
  if (method === 4) {
    return guessPaeth(left, above, corner);
  }
  return 0;
}

/**
 * Paeth 預測：先算出 左 + 上 - 左上，再從三個鄰居中選最接近的一個。
 * @param {number} left - 左邊的值
 * @param {number} above - 上面的值
 * @param {number} corner - 左上角的值
 * @returns {number} 猜測的值
 */
function guessPaeth(left, above, corner) {
  const estimate = left + above - corner;
  const toLeft = Math.abs(estimate - left);
  const toAbove = Math.abs(estimate - above);
  const toCorner = Math.abs(estimate - corner);
  if (toLeft <= toAbove && toLeft <= toCorner) {
    return left;
  }
  if (toAbove <= toCorner) {
    return above;
  }
  return corner;
}

/**
 * 評估一列差值的好壞：把所有差值的大小加起來，越小越好。
 * @param {Uint8Array} row - 差值
 * @returns {number} 總和
 */
function measureRow(row) {
  let sum = 0;
  for (let x = 0; x < row.length; x = x + 1) {
    if (row[x] < 128) {
      sum = sum + row[x];
    } else {
      sum = sum + 256 - row[x]; // 128 以上代表負數
    }
  }
  return sum;
}

/* ---------- 步驟 2：LZ77 ---------- */

/**
 * 用 LZ77 與霍夫曼編碼壓縮一段資料（Deflate），並加上開頭與驗證碼。
 * @param {Uint8Array} data - 要壓縮的資料
 * @returns {Object} { bytes, matchCount: 抄寫幾次, copiedCount: 一共抄了幾個 byte }
 */
function deflate(data) {
  const items = findRepeats(data);
  const writer = createBitWriter(false);
  let copiedCount = 0;
  let matchCount = 0;
  for (let i = 0; i < items.count; i = i + 1) {
    if (items.lengths[i] > 0) {
      matchCount = matchCount + 1;
      copiedCount = copiedCount + items.lengths[i];
    }
  }

  for (let start = 0; start < items.count; start = start + ITEMS_PER_BLOCK) {
    const end = Math.min(start + ITEMS_PER_BLOCK, items.count);
    writeDeflateBlock(writer, items, start, end, end === items.count);
  }

  return {
    // 開頭兩個 byte 說明壓縮方法，最後 4 個 byte 是驗證碼
    bytes: joinBytes([[0x78, 0x9c], finishBitWriter(writer, 0), numberToBytes(computeAdler(data), 4)]),
    matchCount: matchCount,
    copiedCount: copiedCount
  };
}

/**
 * 把資料變成一串項目。每個項目是「一個 byte」或「往回幾格、抄幾個」。
 * lengths 是 0 代表一個 byte，內容放在 values；大於 0 代表抄寫，距離放在 values。
 * @param {Uint8Array} data - 要壓縮的資料
 * @returns {Object} { count, lengths, values }
 */
function findRepeats(data) {
  const items = {
    count: 0,
    lengths: new Uint16Array(data.length),
    values: new Uint16Array(data.length)
  };

  // 記住「同樣開頭的 3 個 byte」上一次出現在哪裡。latest 是最近一次，previous 串起更早的位置
  const latest = new Int32Array(65536).fill(-1);
  const previous = new Int32Array(data.length);

  let position = 0;
  while (position < data.length) {
    const match = findLongestMatch(data, position, latest, previous);
    let step = 1;
    if (match.length >= SHORTEST_MATCH) {
      items.lengths[items.count] = match.length;
      items.values[items.count] = match.distance;
      step = match.length;
    } else {
      items.values[items.count] = data[position];
    }
    items.count = items.count + 1;

    // 走過的每個位置都要記下來，之後才找得到
    for (let i = 0; i < step; i = i + 1) {
      rememberPosition(data, position + i, latest, previous);
    }
    position = position + step;
  }
  return items;
}

/**
 * 把接下來的 3 個 byte 混合成一個編號，用來快速找到開頭相同的位置。
 * @param {Uint8Array} data - 資料
 * @param {number} position - 目前的位置
 * @returns {number} 0 到 65535 的編號
 */
function hashPosition(data, position) {
  return (data[position] * 1024 + data[position + 1] * 32 + data[position + 2]) & 65535;
}

/**
 * 記下目前的位置，並和上一個相同編號的位置串起來。
 * @param {Uint8Array} data - 資料
 * @param {number} position - 目前的位置
 * @param {Int32Array} latest - 每個編號最近一次出現的位置，-1 代表沒有
 * @param {Int32Array} previous - 每個位置的上一個相同編號的位置
 */
function rememberPosition(data, position, latest, previous) {
  if (position + SHORTEST_MATCH <= data.length) {
    const hash = hashPosition(data, position);
    previous[position] = latest[hash];
    latest[hash] = position;
  }
}

/**
 * 在前面的資料裡，找出和目前位置重複最長的一段。
 * @param {Uint8Array} data - 資料
 * @param {number} position - 目前的位置
 * @param {Int32Array} latest - 每個編號最近一次出現的位置
 * @param {Int32Array} previous - 每個位置的上一個相同編號的位置
 * @returns {Object} { length, distance }，找不到或不划算時 length 是 0
 */
function findLongestMatch(data, position, latest, previous) {
  const best = { length: 0, distance: 0 };
  const longest = Math.min(LONGEST_MATCH, data.length - position);
  if (longest < SHORTEST_MATCH) {
    return best;
  }

  let candidate = latest[hashPosition(data, position)];
  let tries = 0;
  while (candidate >= 0 && position - candidate <= WINDOW_SIZE && tries < SEARCH_LIMIT) {
    // 先比較目前最長的下一個 byte，不同就不可能更長，可以省下時間
    if (data[candidate + best.length] === data[position + best.length]) {
      let length = 0;
      while (length < longest && data[candidate + length] === data[position + length]) {
        length = length + 1;
      }
      if (length > best.length) {
        best.length = length;
        best.distance = position - candidate;
        if (length === longest) {
          break;
        }
      }
    }
    candidate = previous[candidate];
    tries = tries + 1;
  }

  if (best.length < WORTHWHILE_MATCH) {
    best.length = 0;
  }
  return best;
}

/* ---------- 步驟 3：霍夫曼編碼 ---------- */

/**
 * 寫出一段資料：先寫這一段專用的霍夫曼表，再寫所有項目。
 * @param {Object} writer - 寫入器
 * @param {Object} items - findRepeats 的結果
 * @param {number} start - 從第幾個項目開始
 * @param {number} end - 到第幾個項目之前結束
 * @param {boolean} isLast - 是不是最後一段
 */
function writeDeflateBlock(writer, items, start, end, isLast) {
  // 數出每個符號的次數。一般的 byte 與抄寫長度共用一張表，距離用另一張
  const mainFrequencies = new Array(286).fill(0);
  const distanceFrequencies = new Array(30).fill(0);
  mainFrequencies[END_OF_DATA] = 1;
  for (let i = start; i < end; i = i + 1) {
    if (items.lengths[i] === 0) {
      mainFrequencies[items.values[i]] = mainFrequencies[items.values[i]] + 1;
    } else {
      const lengthSymbol = 257 + findRange(LENGTH_BASES, items.lengths[i]);
      const distanceSymbol = findRange(DISTANCE_BASES, items.values[i]);
      mainFrequencies[lengthSymbol] = mainFrequencies[lengthSymbol] + 1;
      distanceFrequencies[distanceSymbol] = distanceFrequencies[distanceSymbol] + 1;
    }
  }

  const mainLengths = buildCodeLengths(mainFrequencies, 15);
  const mainCodes = assignCodes(mainLengths);
  const distanceLengths = buildCodeLengths(distanceFrequencies, 15);
  const distanceCodes = assignCodes(distanceLengths);

  if (isLast) {
    writeBit(writer, 1);
  } else {
    writeBit(writer, 0);
  }
  writeBitsFromLow(writer, 2, 2); // 2 代表自己準備霍夫曼表
  writeCodeLengths(writer, mainLengths, distanceLengths);

  for (let i = start; i < end; i = i + 1) {
    const value = items.values[i];
    const length = items.lengths[i];
    if (length === 0) {
      writeBitsFromHigh(writer, mainCodes[value], mainLengths[value]);
    } else {
      const lengthRange = findRange(LENGTH_BASES, length);
      const distanceRange = findRange(DISTANCE_BASES, value);
      writeBitsFromHigh(writer, mainCodes[257 + lengthRange], mainLengths[257 + lengthRange]);
      writeBitsFromLow(writer, length - LENGTH_BASES[lengthRange], LENGTH_EXTRA_BITS[lengthRange]);
      writeBitsFromHigh(writer, distanceCodes[distanceRange], distanceLengths[distanceRange]);
      writeBitsFromLow(writer, value - DISTANCE_BASES[distanceRange], DISTANCE_EXTRA_BITS[distanceRange]);
    }
  }
  writeBitsFromHigh(writer, mainCodes[END_OF_DATA], mainLengths[END_OF_DATA]);
}

/**
 * 找出數字落在哪一個範圍，也就是最後一個「起點小於等於它」的編號。
 * @param {number[]} bases - 每個範圍的起點，由小到大
 * @param {number} value - 要找的數字
 * @returns {number} 範圍的編號
 */
function findRange(bases, value) {
  let index = bases.length - 1;
  while (bases[index] > value) {
    index = index - 1;
  }
  return index;
}

/**
 * 寫出兩張霍夫曼表的代碼長度。長度本身也有很多重複，所以再壓縮一次：
 *   0 到 15  就是這個長度
 *   16       重複前一個長度 3 到 6 次
 *   17       連續 3 到 10 個 0
 *   18       連續 11 到 138 個 0
 * @param {Object} writer - 寫入器
 * @param {Uint8Array} mainLengths - 第一張表的代碼長度
 * @param {Uint8Array} distanceLengths - 距離表的代碼長度
 */
function writeCodeLengths(writer, mainLengths, distanceLengths) {
  const all = joinBytes([mainLengths, distanceLengths]);
  const steps = shortenLengths(all);

  const frequencies = new Array(19).fill(0);
  for (let i = 0; i < steps.length; i = i + 1) {
    frequencies[steps[i].symbol] = frequencies[steps[i].symbol] + 1;
  }
  const lengths = buildCodeLengths(frequencies, 7);
  const codes = assignCodes(lengths);

  writeBitsFromLow(writer, mainLengths.length - 257, 5);
  writeBitsFromLow(writer, distanceLengths.length - 1, 5);
  writeBitsFromLow(writer, 19 - 4, 4);
  for (let i = 0; i < 19; i = i + 1) {
    writeBitsFromLow(writer, lengths[LENGTH_CODE_ORDER[i]], 3);
  }
  for (let i = 0; i < steps.length; i = i + 1) {
    const step = steps[i];
    writeBitsFromHigh(writer, codes[step.symbol], lengths[step.symbol]);
    writeBitsFromLow(writer, step.extra, step.extraBits);
  }
}

/**
 * 把一串代碼長度中連續重複的部分合併。
 * @param {Uint8Array} lengths - 代碼長度
 * @returns {Object[]} 每一項是 { symbol, extra, extraBits }
 */
function shortenLengths(lengths) {
  const steps = [];
  let position = 0;
  while (position < lengths.length) {
    const value = lengths[position];
    let run = 1;
    while (position + run < lengths.length && lengths[position + run] === value) {
      run = run + 1;
    }

    if (value === 0 && run >= 11) {
      run = Math.min(run, 138);
      steps.push({ symbol: 18, extra: run - 11, extraBits: 7 });
    } else if (value === 0 && run >= 3) {
      steps.push({ symbol: 17, extra: run - 3, extraBits: 3 });
    } else if (value !== 0 && run >= 4) {
      run = Math.min(run, 7); // 先寫一次數值，再重複 3 到 6 次
      steps.push({ symbol: value, extra: 0, extraBits: 0 });
      steps.push({ symbol: 16, extra: run - 4, extraBits: 2 });
    } else {
      run = 1;
      steps.push({ symbol: value, extra: 0, extraBits: 0 });
    }
    position = position + run;
  }
  return steps;
}

/* ---------- 檔案格式與驗證碼 ---------- */

/**
 * 組出 PNG 的一個區段：長度、名稱、內容、驗證碼。
 * @param {string} name - 4 個字母的名稱
 * @param {Uint8Array} content - 內容
 * @returns {Uint8Array} 完整的區段
 */
function pngChunk(name, content) {
  const nameBytes = [];
  for (let i = 0; i < 4; i = i + 1) {
    nameBytes.push(name.charCodeAt(i));
  }
  const checked = joinBytes([nameBytes, content]);
  return joinBytes([numberToBytes(content.length, 4), checked, numberToBytes(computeCrc(checked), 4)]);
}

/**
 * 建立 CRC32 的查詢表。CRC32 用來檢查資料有沒有損壞。
 * @returns {Uint32Array} 256 個值
 */
function createCrcTable() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i = i + 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit = bit + 1) {
      if ((value & 1) === 1) {
        value = (value >>> 1) ^ 0xedb88320;
      } else {
        value = value >>> 1;
      }
    }
    table[i] = value;
  }
  return table;
}

/**
 * 計算一段資料的 CRC32。
 * @param {Uint8Array} bytes - 資料
 * @returns {number} 驗證碼
 */
function computeCrc(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i = i + 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0; // >>> 0 把結果當成沒有負號的數字
}

/**
 * 計算一段資料的 Adler32，另一種驗證碼，用在 Deflate 資料的結尾。
 * @param {Uint8Array} bytes - 資料
 * @returns {number} 驗證碼
 */
function computeAdler(bytes) {
  let sum = 1;
  let sumOfSums = 0;
  for (let i = 0; i < bytes.length; i = i + 1) {
    sum = (sum + bytes[i]) % 65521;
    sumOfSums = (sumOfSums + sum) % 65521;
  }
  return sumOfSums * 65536 + sum;
}

/* ---------- 解壓縮：主流程 ---------- */

/**
 * 解開一個 .png 檔。
 * @param {Uint8Array} bytes - 檔案內容
 * @returns {Object} 還原後的圖片，格式見 createImage
 */
function decodePng(bytes) {
  for (let i = 0; i < PNG_SIGNATURE.length; i = i + 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      throw new Error("這不是 PNG 檔。");
    }
  }
  const file = readPngChunks(bytes);
  const channels = countPngChannels(file.colorType);
  const rowSize = file.width * channels;

  const filtered = inflate(joinBytes(file.dataParts));
  if (filtered.length < (rowSize + 1) * file.height) {
    throw new Error("PNG 檔不完整，像素數量不足。");
  }
  const samples = restoreRows(filtered, rowSize, file.height, channels);
  return createImage(file.width, file.height, expandChannels(samples, file, channels));
}

/**
 * 讀出 PNG 的所有區段，並檢查驗證碼。
 * @param {Uint8Array} bytes - 檔案內容
 * @returns {Object} 圖片大小、色彩類型、調色盤與壓縮資料
 */
function readPngChunks(bytes) {
  const file = { width: 0, height: 0, colorType: 0, palette: null, alpha: null, dataParts: [] };
  let position = 8;
  let isFinished = false;
  while (!isFinished) {
    if (position + 12 > bytes.length) {
      throw new Error("PNG 檔不完整，資料提早結束。");
    }
    const length = bytesToNumber(bytes, position, 4);
    const checked = bytes.subarray(position + 4, position + 8 + length);
    const name = String.fromCharCode(checked[0], checked[1], checked[2], checked[3]);
    const content = checked.subarray(4);
    if (computeCrc(checked) !== bytesToNumber(bytes, position + 8 + length, 4)) {
      throw new Error("PNG 檔損壞，驗證碼不正確。");
    }

    if (name === "IHDR") {
      readPngHeader(content, file);
    } else if (name === "PLTE") {
      file.palette = content;
    } else if (name === "tRNS") {
      file.alpha = content;
    } else if (name === "IDAT") {
      file.dataParts.push(content);
    } else if (name === "IEND") {
      isFinished = true;
    }
    position = position + 12 + length;
  }
  return file;
}

/**
 * 讀取圖片大小與色彩類型。
 * @param {Uint8Array} content - IHDR 區段的內容
 * @param {Object} file - 要填入的資料
 */
function readPngHeader(content, file) {
  file.width = bytesToNumber(content, 0, 4);
  file.height = bytesToNumber(content, 4, 4);
  file.colorType = content[9];
  if (file.width === 0 || file.height === 0) {
    throw new Error("PNG 檔損壞，圖片大小是 0。");
  }
  if (content[8] !== 8 || content[12] !== 0) {
    throw new Error("目前只能解開每個顏色 8 位元、沒有交錯排列的 PNG。");
  }
}

/**
 * 每種色彩類型，一個像素要存幾個值。
 * @param {number} colorType - 色彩類型
 * @returns {number} 1 到 4
 */
function countPngChannels(colorType) {
  if (colorType === PNG_GRAY || colorType === PNG_PALETTE) {
    return 1;
  }
  if (colorType === PNG_GRAY_ALPHA) {
    return 2;
  }
  if (colorType === PNG_COLOR) {
    return 3;
  }
  if (colorType === PNG_COLOR_ALPHA) {
    return 4;
  }
  throw new Error("PNG 檔損壞，色彩類型不正確。");
}

/* ---------- 解壓縮：反向預測 ---------- */

/**
 * 倒回預測：用同樣的方法猜，再加上差值，就得到原本的值。
 * @param {Uint8Array} filtered - 預測後的資料，每列第一個 byte 是方法編號
 * @param {number} rowSize - 一列有幾個值
 * @param {number} rowCount - 一共有幾列
 * @param {number} channels - 每個像素有幾個值
 * @returns {Uint8Array} 原本的值
 */
function restoreRows(filtered, rowSize, rowCount, channels) {
  const samples = new Uint8Array(rowSize * rowCount);
  for (let y = 0; y < rowCount; y = y + 1) {
    const from = y * (rowSize + 1);
    const to = y * rowSize;
    const method = filtered[from];
    if (method > 4) {
      throw new Error("PNG 檔損壞，預測方法不正確。");
    }
    for (let x = 0; x < rowSize; x = x + 1) {
      let left = 0;
      let above = 0;
      let corner = 0;
      if (x >= channels) {
        left = samples[to + x - channels];
      }
      if (y > 0) {
        above = samples[to + x - rowSize];
      }
      if (x >= channels && y > 0) {
        corner = samples[to + x - rowSize - channels];
      }
      samples[to + x] = filtered[from + 1 + x] + guessValue(method, left, above, corner);
    }
  }
  return samples;
}

/**
 * 把取出的值補回 RGBA。
 * @param {Uint8Array} samples - 依序排列的值
 * @param {Object} file - 圖片大小、色彩類型與調色盤
 * @param {number} channels - 每個像素有幾個值
 * @returns {Uint8ClampedArray} RGBA 像素
 */
function expandChannels(samples, file, channels) {
  const pixelCount = file.width * file.height;
  const data = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i = i + 1) {
    const from = i * channels;
    const to = i * 4;
    data[to + 3] = 255;
    if (file.colorType === PNG_PALETTE) {
      const index = samples[from];
      data[to] = file.palette[index * 3];
      data[to + 1] = file.palette[index * 3 + 1];
      data[to + 2] = file.palette[index * 3 + 2];
      if (file.alpha !== null && index < file.alpha.length) {
        data[to + 3] = file.alpha[index];
      }
    } else if (channels <= 2) {
      data[to] = samples[from];
      data[to + 1] = samples[from];
      data[to + 2] = samples[from];
    } else {
      data[to] = samples[from];
      data[to + 1] = samples[from + 1];
      data[to + 2] = samples[from + 2];
    }
    if (channels === 2 || channels === 4) {
      data[to + 3] = samples[from + channels - 1];
    }
  }
  return data;
}

/* ---------- 解壓縮：解開 Deflate ---------- */

/**
 * 解開 Deflate 資料，是 deflate 的相反。
 * @param {Uint8Array} bytes - 壓縮資料
 * @returns {Uint8Array} 原本的資料
 */
function inflate(bytes) {
  if ((bytes[0] & 15) !== 8 || (bytes[0] * 256 + bytes[1]) % 31 !== 0) {
    throw new Error("壓縮資料損壞，開頭不正確。");
  }
  const reader = createBitReader(bytes.subarray(2), false);
  const output = createBitWriter(false); // 借用寫入器存放結果，空間不夠時會自動加大

  let isLast = false;
  while (!isLast) {
    isLast = readBit(reader) === 1;
    const kind = readBitsFromLow(reader, 2);
    if (kind === 0) {
      copyStoredBlock(reader, output);
    } else if (kind === 1) {
      readDeflateItems(reader, output, createFixedTables());
    } else if (kind === 2) {
      readDeflateItems(reader, output, readCodeLengths(reader));
    } else {
      throw new Error("壓縮資料損壞，區段種類不正確。");
    }
  }
  return output.bytes.slice(0, output.length);
}

/**
 * 沒有壓縮的區段：直接照抄。
 * @param {Object} reader - 讀取器
 * @param {Object} output - 存放結果的寫入器
 */
function copyStoredBlock(reader, output) {
  if (reader.used > 0) { // 從下一個完整的 byte 開始
    reader.used = 0;
    reader.position = reader.position + 1;
  }
  const length = readBitsFromLow(reader, 16);
  readBitsFromLow(reader, 16); // 長度的檢查碼，不需要使用
  for (let i = 0; i < length; i = i + 1) {
    writeByte(output, readBitsFromLow(reader, 8));
  }
}

/**
 * 標準內建的霍夫曼表。這個網站壓縮時不使用，但其他軟體的檔案可能會用到。
 * @returns {Object} { main, distance }
 */
function createFixedTables() {
  const mainLengths = new Uint8Array(288);
  mainLengths.fill(8, 0, 144);
  mainLengths.fill(9, 144, 256);
  mainLengths.fill(7, 256, 280);
  mainLengths.fill(8, 280, 288);
  const distanceLengths = new Uint8Array(30).fill(5);
  return { main: createDecodeTable(mainLengths), distance: createDecodeTable(distanceLengths) };
}

/**
 * 讀出這一段專用的霍夫曼表，是 writeCodeLengths 的相反。
 * @param {Object} reader - 讀取器
 * @returns {Object} { main, distance }
 */
function readCodeLengths(reader) {
  const mainCount = readBitsFromLow(reader, 5) + 257;
  const distanceCount = readBitsFromLow(reader, 5) + 1;
  const orderCount = readBitsFromLow(reader, 4) + 4;
  const orderLengths = new Uint8Array(19);
  for (let i = 0; i < orderCount; i = i + 1) {
    orderLengths[LENGTH_CODE_ORDER[i]] = readBitsFromLow(reader, 3);
  }
  const orderTable = createDecodeTable(orderLengths);

  const lengths = new Uint8Array(mainCount + distanceCount);
  let position = 0;
  while (position < lengths.length) {
    const symbol = readSymbol(reader, orderTable);
    let value = symbol;
    let run = 1;
    if (symbol === 16) {
      if (position === 0) {
        throw new Error("壓縮資料損壞，沒有可以重複的長度。");
      }
      value = lengths[position - 1];
      run = 3 + readBitsFromLow(reader, 2);
    } else if (symbol === 17) {
      value = 0;
      run = 3 + readBitsFromLow(reader, 3);
    } else if (symbol === 18) {
      value = 0;
      run = 11 + readBitsFromLow(reader, 7);
    }
    for (let i = 0; i < run; i = i + 1) {
      lengths[position] = value;
      position = position + 1;
    }
  }
  return {
    main: createDecodeTable(lengths.subarray(0, mainCount)),
    distance: createDecodeTable(lengths.subarray(mainCount))
  };
}

/**
 * 讀出一段裡的所有項目：一般的 byte 直接放進結果，抄寫則從前面複製。
 * @param {Object} reader - 讀取器
 * @param {Object} output - 存放結果的寫入器
 * @param {Object} tables - 兩張霍夫曼表
 */
function readDeflateItems(reader, output, tables) {
  let symbol = readSymbol(reader, tables.main);
  while (symbol !== END_OF_DATA) {
    if (symbol < END_OF_DATA) {
      writeByte(output, symbol);
    } else {
      const lengthRange = symbol - 257;
      const length = LENGTH_BASES[lengthRange] + readBitsFromLow(reader, LENGTH_EXTRA_BITS[lengthRange]);
      const distanceRange = readSymbol(reader, tables.distance);
      const distance = DISTANCE_BASES[distanceRange] +
                       readBitsFromLow(reader, DISTANCE_EXTRA_BITS[distanceRange]);
      if (distance > output.length) {
        throw new Error("壓縮資料損壞，抄寫的位置不存在。");
      }
      for (let i = 0; i < length; i = i + 1) {
        writeByte(output, output.bytes[output.length - distance]);
      }
    }
    symbol = readSymbol(reader, tables.main);
  }
}

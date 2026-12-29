/**
 * @file huffman.js - 位元的讀寫與霍夫曼編碼，JPEG 與 PNG 共用
 *
 * 電腦以 byte（8 個位元）為單位存檔，但霍夫曼代碼的長度不固定，可能是 3 個或 11 個位元。
 * 所以需要一個工具，把長短不一的代碼接起來，湊滿 8 個位元就存成一個 byte。
 *
 * 霍夫曼編碼的想法：常出現的符號用短代碼，少出現的符號用長代碼，總長度就會變短。
 * 這個檔案分成四個部分：寫入位元、讀取位元、產生代碼、解讀代碼。
 *
 * JPEG 與 PNG 放位元的方向不同：
 *   JPEG 從 byte 的最高位開始放（highFirst 是 true）
 *   PNG  從 byte 的最低位開始放（highFirst 是 false）
 */

/* ---------- 寫入位元 ---------- */

/**
 * 建立一個空的寫入器。
 * @param {boolean} highFirst - true 代表從最高位開始放，false 代表從最低位開始放
 * @returns {Object} 寫入器
 */
function createBitWriter(highFirst) {
  return {
    highFirst: highFirst,
    bytes: new Uint8Array(1024), // 已經寫好的 byte，不夠時會加大
    length: 0,                   // 已經寫好幾個 byte
    current: 0,                  // 還沒湊滿的 byte
    filled: 0                    // 還沒湊滿的 byte 裡面有幾個位元
  };
}

/**
 * 加入一個完整的 byte。空間不夠時，換成兩倍大的陣列。
 * @param {Object} writer - 寫入器
 * @param {number} value - 0 到 255 的整數
 */
function writeByte(writer, value) {
  if (writer.length === writer.bytes.length) {
    const larger = new Uint8Array(writer.bytes.length * 2);
    larger.set(writer.bytes);
    writer.bytes = larger;
  }
  writer.bytes[writer.length] = value;
  writer.length = writer.length + 1;
}

/**
 * 寫入一個位元。湊滿 8 個時，存成一個 byte。
 * @param {Object} writer - 寫入器
 * @param {number} bit - 0 或 1
 */
function writeBit(writer, bit) {
  if (writer.highFirst) {
    writer.current = writer.current * 2 + bit;
  } else {
    writer.current = writer.current + bit * Math.pow(2, writer.filled);
  }
  writer.filled = writer.filled + 1;

  if (writer.filled === 8) {
    writeByte(writer, writer.current);
    writer.current = 0;
    writer.filled = 0;
  }
}

/**
 * 寫入一個數字，從數字的最高位元開始寫。霍夫曼代碼都用這種順序。
 * @param {Object} writer - 寫入器
 * @param {number} value - 要寫入的數字
 * @param {number} count - 用幾個位元表示
 */
function writeBitsFromHigh(writer, value, count) {
  for (let i = count - 1; i >= 0; i = i - 1) {
    writeBit(writer, (value >> i) & 1);
  }
}

/**
 * 寫入一個數字，從數字的最低位元開始寫。PNG 裡一般的數字用這種順序。
 * @param {Object} writer - 寫入器
 * @param {number} value - 要寫入的數字
 * @param {number} count - 用幾個位元表示
 */
function writeBitsFromLow(writer, value, count) {
  for (let i = 0; i < count; i = i + 1) {
    writeBit(writer, (value >> i) & 1);
  }
}

/**
 * 結束寫入：把最後一個 byte 補滿，再取出全部資料。
 * @param {Object} writer - 寫入器
 * @param {number} fillBit - 用來補滿的位元，JPEG 規定補 1，PNG 補 0
 * @returns {Uint8Array} 寫好的資料
 */
function finishBitWriter(writer, fillBit) {
  while (writer.filled > 0) {
    writeBit(writer, fillBit);
  }
  return writer.bytes.slice(0, writer.length);
}

/* ---------- 讀取位元 ---------- */

/**
 * 建立讀取器，從第一個位元開始讀。
 * @param {Uint8Array} bytes - 要讀取的資料
 * @param {boolean} highFirst - true 代表從最高位開始讀，false 代表從最低位開始讀
 * @returns {Object} 讀取器
 */
function createBitReader(bytes, highFirst) {
  return {
    highFirst: highFirst,
    bytes: bytes,
    position: 0, // 目前讀到第幾個 byte
    used: 0      // 這個 byte 已經讀了幾個位元
  };
}

/**
 * 讀取一個位元。
 * @param {Object} reader - 讀取器
 * @returns {number} 0 或 1
 */
function readBit(reader) {
  if (reader.position >= reader.bytes.length) {
    throw new Error("檔案不完整，資料提早結束。");
  }
  const byte = reader.bytes[reader.position];
  let bit;
  if (reader.highFirst) {
    bit = (byte >> (7 - reader.used)) & 1;
  } else {
    bit = (byte >> reader.used) & 1;
  }

  reader.used = reader.used + 1;
  if (reader.used === 8) {
    reader.used = 0;
    reader.position = reader.position + 1;
  }
  return bit;
}

/**
 * 讀取一個數字，先讀到的位元是高位。
 * @param {Object} reader - 讀取器
 * @param {number} count - 要讀幾個位元
 * @returns {number} 讀到的數字
 */
function readBitsFromHigh(reader, count) {
  let value = 0;
  for (let i = 0; i < count; i = i + 1) {
    value = value * 2 + readBit(reader);
  }
  return value;
}

/**
 * 讀取一個數字，先讀到的位元是低位。
 * @param {Object} reader - 讀取器
 * @param {number} count - 要讀幾個位元
 * @returns {number} 讀到的數字
 */
function readBitsFromLow(reader, count) {
  let value = 0;
  for (let i = 0; i < count; i = i + 1) {
    value = value + readBit(reader) * Math.pow(2, i);
  }
  return value;
}

/* ---------- 產生代碼 ---------- */

/**
 * 依照每個符號的出現次數，決定每個代碼的長度。
 * 做法是建立霍夫曼樹：每次挑出次數最少的兩組合併，直到剩下一組。
 * 代碼太長時，把次數都減半再重做一次，次數的差距變小，樹就會變矮。
 * @param {Array} frequencies - 每個符號出現幾次，索引就是符號編號
 * @param {number} maxLength - 代碼最長可以有幾個位元
 * @returns {Uint8Array} 每個符號的代碼長度，0 代表沒有出現
 */
function buildCodeLengths(frequencies, maxLength) {
  let weights = Array.from(frequencies);
  let lengths = measureTree(weights);

  while (findLargest(lengths) > maxLength) {
    const halved = [];
    for (let i = 0; i < weights.length; i = i + 1) {
      halved.push(Math.ceil(weights[i] / 2)); // 進位，出現過的符號才不會變成 0 次
    }
    weights = halved;
    lengths = measureTree(weights);
  }
  return lengths;
}

/**
 * 建立一棵霍夫曼樹，回傳每個符號在樹裡的深度。深度就是代碼的長度。
 * @param {Array} weights - 每個符號出現幾次
 * @returns {Uint8Array} 每個符號的深度
 */
function measureTree(weights) {
  const symbolCount = weights.length;
  const lengths = new Uint8Array(symbolCount);

  // 每個出現過的符號，一開始各自是一組
  const groups = [];
  for (let symbol = 0; symbol < symbolCount; symbol = symbol + 1) {
    if (weights[symbol] > 0) {
      groups.push({ weight: weights[symbol], symbols: [symbol] });
    }
  }

  // 只有一種符號時沒有東西可以合併，代碼長度直接給 1
  if (groups.length === 1) {
    lengths[groups[0].symbols[0]] = 1;
    return lengths;
  }

  while (groups.length > 1) {
    const first = takeLightestGroup(groups);
    const second = takeLightestGroup(groups);
    const merged = {
      weight: first.weight + second.weight,
      symbols: first.symbols.concat(second.symbols)
    };
    // 合併一次，裡面每個符號都往下移一層，代碼就多 1 個位元
    for (let i = 0; i < merged.symbols.length; i = i + 1) {
      const symbol = merged.symbols[i];
      lengths[symbol] = lengths[symbol] + 1;
    }
    groups.push(merged);
  }
  return lengths;
}

/**
 * 找出次數最少的一組，並從清單裡拿掉。
 * @param {Object[]} groups - 目前剩下的組，會直接改變
 * @returns {Object} 次數最少的那一組
 */
function takeLightestGroup(groups) {
  let lightest = 0;
  for (let i = 1; i < groups.length; i = i + 1) {
    if (groups[i].weight < groups[lightest].weight) {
      lightest = i;
    }
  }
  const group = groups[lightest];
  groups.splice(lightest, 1);
  return group;
}

/**
 * 找出陣列中最大的數字。
 * @param {Uint8Array} values - 數字陣列
 * @returns {number} 最大值
 */
function findLargest(values) {
  let largest = 0;
  for (let i = 0; i < values.length; i = i + 1) {
    if (values[i] > largest) {
      largest = values[i];
    }
  }
  return largest;
}

/**
 * 依照代碼長度分配實際的代碼。
 * 規則是由短到長、同樣長度的依符號編號順序，每次加 1。
 * 壓縮端與解壓縮端用同樣的規則，檔案裡就只需要存長度，不需要存代碼。
 * @param {Uint8Array} lengths - 每個符號的代碼長度
 * @returns {Uint32Array} 每個符號的代碼
 */
function assignCodes(lengths) {
  const codes = new Uint32Array(lengths.length);
  const longest = findLargest(lengths);
  let code = 0;
  for (let length = 1; length <= longest; length = length + 1) {
    for (let symbol = 0; symbol < lengths.length; symbol = symbol + 1) {
      if (lengths[symbol] === length) {
        codes[symbol] = code;
        code = code + 1;
      }
    }
    code = code * 2; // 代碼多一個位元，等於在後面補 0
  }
  return codes;
}

/* ---------- 解讀代碼 ---------- */

/**
 * 整理成解碼用的表：每種長度有幾個代碼，以及依代碼順序排好的符號。
 * @param {Uint8Array} lengths - 每個符號的代碼長度
 * @returns {Object} { counts, symbols }
 */
function createDecodeTable(lengths) {
  const longest = findLargest(lengths);
  const counts = [0]; // 第 0 格沒有使用
  const symbols = [];
  for (let length = 1; length <= longest; length = length + 1) {
    let count = 0;
    for (let symbol = 0; symbol < lengths.length; symbol = symbol + 1) {
      if (lengths[symbol] === length) {
        symbols.push(symbol);
        count = count + 1;
      }
    }
    counts.push(count);
  }
  return { counts: counts, symbols: symbols };
}

/**
 * 從位元流讀出一個符號。每多讀一個位元，就檢查是不是這個長度的代碼。
 * @param {Object} reader - 讀取器
 * @param {Object} table - 解碼用的表，由 createDecodeTable 建立
 * @returns {number} 符號編號
 */
function readSymbol(reader, table) {
  let code = 0;       // 目前讀到的位元組成的數字
  let firstCode = 0;  // 這個長度的第一個代碼
  let firstIndex = 0; // 第一個代碼對應到 symbols 的第幾格
  for (let length = 1; length < table.counts.length; length = length + 1) {
    code = code + readBit(reader);
    const count = table.counts[length];
    if (code < firstCode + count) {
      return table.symbols[firstIndex + code - firstCode];
    }
    firstIndex = firstIndex + count;
    firstCode = (firstCode + count) * 2;
    code = code * 2;
  }
  throw new Error("檔案損壞，出現不存在的霍夫曼代碼。");
}

/* ---------- 位元組工具 ---------- */

/**
 * 把好幾段資料依序接成一段。
 * @param {Array[]} parts - 每一項是 Uint8Array 或數字陣列
 * @returns {Uint8Array} 接好的資料
 */
function joinBytes(parts) {
  let total = 0;
  for (let i = 0; i < parts.length; i = i + 1) {
    total = total + parts[i].length;
  }
  const joined = new Uint8Array(total);
  let position = 0;
  for (let i = 0; i < parts.length; i = i + 1) {
    joined.set(parts[i], position);
    position = position + parts[i].length;
  }
  return joined;
}

/**
 * 把一個數字拆成幾個 byte，高位在前。JPEG 與 PNG 的檔案都用這種順序。
 * @param {number} value - 0 以上的整數
 * @param {number} count - 要拆成幾個 byte
 * @returns {number[]} 拆好的 byte
 */
function numberToBytes(value, count) {
  const bytes = [];
  for (let i = count - 1; i >= 0; i = i - 1) {
    bytes.push(Math.floor(value / Math.pow(256, i)) % 256);
  }
  return bytes;
}

/**
 * 把幾個 byte 組回一個數字，高位在前。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {number} start - 從第幾個 byte 開始
 * @param {number} count - 有幾個 byte
 * @returns {number} 組成的數字
 */
function bytesToNumber(bytes, start, count) {
  let value = 0;
  for (let i = 0; i < count; i = i + 1) {
    value = value * 256 + bytes[start + i];
  }
  return value;
}

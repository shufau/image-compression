/**
 * @file jpeg.js - 失真壓縮：JPEG 的壓縮與解壓縮
 *
 * 壓縮的步驟：
 *   1. 色彩轉換  把紅綠藍換成一個亮度 Y 與兩個顏色 Cb、Cr（灰階圖只有亮度，跳過這一步）
 *   2. DCT       把每個 8x8 方塊改寫成 64 種紋理各要多少
 *   3. 量化      每個數字除以量化值再四捨五入，失真主要發生在這裡
 *   4. 熵編碼    把整數變成符號，再用霍夫曼編碼寫成位元
 * 解壓縮就是把這四個步驟倒過來做。
 *
 * 對外只有兩個函式：encodeJpeg（壓縮）與 decodeJpeg（解壓縮）。
 */

/* ---------- 標準規定的表格 ---------- */

/** 亮度的量化表（品質 50）。數字越大，那種紋理存得越粗略。 */
const LUMA_QUANT_TABLE = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99
];

/** 顏色的量化表（品質 50）。人眼對顏色比較遲鈍，所以數字更大。 */
const COLOR_QUANT_TABLE = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99
];

/** Zigzag 順序：從左上角的粗紋理，斜著走到右下角的細紋理。 */
const ZIGZAG_ORDER = [
  0, 1, 8, 16, 9, 2, 3, 10,
  17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34,
  27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46,
  53, 60, 61, 54, 47, 55, 62, 63
];

/** DCT 使用的 8x8 矩陣，網頁打開時只計算一次。 */
const DCT_MATRIX = createDctMatrix();

/** 特殊符號：這個方塊後面全部都是 0。 */
const END_OF_BLOCK = 0x00;

/** 特殊符號：連續 16 個 0。 */
const SIXTEEN_ZEROS = 0xf0;

/** 保留符號。JPEG 規定不能使用全部是 1 的代碼，所以讓這個用不到的符號占住它。 */
const RESERVED_SYMBOL = 256;

/* ---------- 壓縮：主流程 ---------- */

/**
 * 壓縮一張圖片。
 * @param {Object} image - 圖片，格式見 createImage
 * @param {number} quality - 品質，1 到 100
 * @param {boolean} halfColor - true 代表顏色的長寬各縮小一半再存
 * @returns {Object} { bytes: 檔案內容, report: 每個步驟的統計 }
 */
function encodeJpeg(image, quality, halfColor) {
  // 步驟 1：色彩轉換
  const planes = createPlanes(image, halfColor);
  const layout = arrangeBlocks(image, planes);

  // 步驟 2、3：DCT 與量化
  const quantTables = [scaleQuantTable(LUMA_QUANT_TABLE, quality)];
  if (!image.isGray) {
    quantTables.push(scaleQuantTable(COLOR_QUANT_TABLE, quality));
  }
  for (let i = 0; i < planes.length; i = i + 1) {
    quantizePlane(planes[i], quantTables[planes[i].tableId]);
  }

  // 步驟 4 要走兩趟。第一趟只數每個符號出現幾次，才知道誰該用短代碼
  const job = { writer: null, frequencies: [], lengths: [], codes: [] };
  for (let i = 0; i < quantTables.length * 2; i = i + 1) {
    job.frequencies.push(new Array(257).fill(0));
  }
  writeAllBlocks(job, planes, layout);

  for (let i = 0; i < job.frequencies.length; i = i + 1) {
    job.lengths.push(buildJpegCodeLengths(job.frequencies[i]));
    job.codes.push(assignCodes(job.lengths[i]));
  }

  // 第二趟才真正寫出位元
  job.writer = createBitWriter(true);
  writeAllBlocks(job, planes, layout);
  const data = protectMarkers(finishBitWriter(job.writer, 1));

  const header = buildJpegHeader(image, planes, quantTables, job.lengths);
  return {
    bytes: joinBytes([header, data, [0xff, 0xd9]]), // 0xffd9 是檔案結束的標記
    report: summarizeJpeg(image, planes)
  };
}

/**
 * 整理每個步驟的統計，給畫面顯示。
 * @param {Object} image - 原始圖片
 * @param {Object[]} planes - 所有平面
 * @returns {Object} 統計數字
 */
function summarizeJpeg(image, planes) {
  let sampleCount = 0;
  let blockCount = 0;
  let zeroCount = 0;
  for (let i = 0; i < planes.length; i = i + 1) {
    const levels = planes[i].levels;
    sampleCount = sampleCount + planes[i].width * planes[i].height;
    blockCount = blockCount + levels.length / 64;
    for (let k = 0; k < levels.length; k = k + 1) {
      if (levels[k] === 0) {
        zeroCount = zeroCount + 1;
      }
    }
  }
  return {
    planeCount: planes.length,
    sampleCount: sampleCount,
    blockCount: blockCount,
    zeroPercent: zeroCount / (blockCount * 64) * 100
  };
}

/* ---------- 步驟 1：色彩轉換 ---------- */

/**
 * 把圖片拆成平面。灰階圖只有 1 個亮度平面，彩色圖有 Y、Cb、Cr 共 3 個。
 * @param {Object} image - 圖片
 * @param {boolean} halfColor - 顏色要不要縮小一半
 * @returns {Object[]} 所有平面
 */
function createPlanes(image, halfColor) {
  const pixelCount = image.width * image.height;
  const luma = new Float32Array(pixelCount);

  if (image.isGray) {
    // 灰階圖的紅綠藍都相同，任何一個就是亮度
    for (let i = 0; i < pixelCount; i = i + 1) {
      luma[i] = image.data[i * 4];
    }
    return [createPlane(image.width, image.height, luma, 0, 1)];
  }

  const blue = new Float32Array(pixelCount);
  const red = new Float32Array(pixelCount);
  for (let i = 0; i < pixelCount; i = i + 1) {
    const r = image.data[i * 4];
    const g = image.data[i * 4 + 1];
    const b = image.data[i * 4 + 2];
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    blue[i] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    red[i] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  }

  if (halfColor) {
    // 亮度每 2x2 個方塊，才搭配 1 個顏色方塊
    return [
      createPlane(image.width, image.height, luma, 0, 2),
      shrinkPlane(createPlane(image.width, image.height, blue, 1, 1)),
      shrinkPlane(createPlane(image.width, image.height, red, 1, 1))
    ];
  }
  return [
    createPlane(image.width, image.height, luma, 0, 1),
    createPlane(image.width, image.height, blue, 1, 1),
    createPlane(image.width, image.height, red, 1, 1)
  ];
}

/**
 * 建立一個平面。
 * @param {number} width - 寬度
 * @param {number} height - 高度
 * @param {Float32Array} samples - 每個位置的值
 * @param {number} tableId - 使用哪一組表格，0 是亮度，1 是顏色
 * @param {number} scale - 一個編碼單位裡，長寬各有幾個方塊
 * @returns {Object} 平面
 */
function createPlane(width, height, samples, tableId, scale) {
  return {
    width: width,
    height: height,
    samples: samples,
    tableId: tableId,
    scale: scale,
    blocksPerRow: 0, // 一列有幾個方塊，由 arrangeBlocks 填入
    blockRows: 0,    // 一共有幾列方塊
    levels: null     // 量化後的整數，由 quantizePlane 填入
  };
}

/**
 * 把平面的長寬各縮小一半：每 2x2 個值取平均。
 * @param {Object} plane - 原本的平面
 * @returns {Object} 縮小後的平面
 */
function shrinkPlane(plane) {
  const width = Math.ceil(plane.width / 2);
  const height = Math.ceil(plane.height / 2);
  const samples = new Float32Array(width * height);
  for (let y = 0; y < height; y = y + 1) {
    for (let x = 0; x < width; x = x + 1) {
      // 圖片邊長是奇數時，最後一行沒有鄰居，就重複使用自己
      const left = x * 2;
      const top = y * 2;
      const right = Math.min(left + 1, plane.width - 1);
      const bottom = Math.min(top + 1, plane.height - 1);
      const sum = plane.samples[top * plane.width + left] +
                  plane.samples[top * plane.width + right] +
                  plane.samples[bottom * plane.width + left] +
                  plane.samples[bottom * plane.width + right];
      samples[y * width + x] = sum / 4;
    }
  }
  return createPlane(width, height, samples, plane.tableId, plane.scale);
}

/**
 * 算出每個平面要切成幾個方塊。
 * JPEG 以「編碼單位」為最小的存放單位。顏色縮小一半時，一個單位是 16x16 像素，否則是 8x8。
 * @param {Object} image - 圖片
 * @param {Object[]} planes - 所有平面，會填入方塊的數量
 * @returns {Object} { unitsPerRow, unitRows }，一共有幾行、幾列編碼單位
 */
function arrangeBlocks(image, planes) {
  const unitSize = planes[0].scale * 8;
  const unitsPerRow = Math.ceil(image.width / unitSize);
  const unitRows = Math.ceil(image.height / unitSize);
  for (let i = 0; i < planes.length; i = i + 1) {
    planes[i].blocksPerRow = unitsPerRow * planes[i].scale;
    planes[i].blockRows = unitRows * planes[i].scale;
  }
  return { unitsPerRow: unitsPerRow, unitRows: unitRows };
}

/* ---------- 步驟 2：DCT ---------- */

/**
 * 建立 DCT 的矩陣。第 0 列是平的，往下每一列的起伏越來越快。
 * @returns {Float64Array} 8x8 的矩陣，一列接一列
 */
function createDctMatrix() {
  const matrix = new Float64Array(64);
  for (let row = 0; row < 8; row = row + 1) {
    let scale = Math.sqrt(2 / 8);
    if (row === 0) {
      scale = Math.sqrt(1 / 8);
    }
    for (let column = 0; column < 8; column = column + 1) {
      matrix[row * 8 + column] = scale * Math.cos((2 * column + 1) * row * Math.PI / 16);
    }
  }
  return matrix;
}

/**
 * 兩個 8x8 矩陣相乘。
 * @param {Float64Array} left - 左邊的矩陣
 * @param {Float64Array} right - 右邊的矩陣
 * @returns {Float64Array} 相乘的結果
 */
function multiplyMatrix(left, right) {
  const result = new Float64Array(64);
  for (let row = 0; row < 8; row = row + 1) {
    for (let column = 0; column < 8; column = column + 1) {
      let sum = 0;
      for (let k = 0; k < 8; k = k + 1) {
        sum = sum + left[row * 8 + k] * right[k * 8 + column];
      }
      result[row * 8 + column] = sum;
    }
  }
  return result;
}

/**
 * 轉置矩陣：把列與行對調。
 * @param {Float64Array} matrix - 8x8 矩陣
 * @returns {Float64Array} 對調後的矩陣
 */
function transposeMatrix(matrix) {
  const result = new Float64Array(64);
  for (let row = 0; row < 8; row = row + 1) {
    for (let column = 0; column < 8; column = column + 1) {
      result[column * 8 + row] = matrix[row * 8 + column];
    }
  }
  return result;
}

/** DCT 矩陣的轉置，也是它的反矩陣。 */
const DCT_MATRIX_TRANSPOSED = transposeMatrix(DCT_MATRIX);

/**
 * 正向 DCT：像素變成 64 種紋理的份量。公式是 A x 像素 x A 的轉置。
 * @param {Float64Array} block - 64 個像素（已經減 128）
 * @returns {Float64Array} 64 個係數
 */
function forwardDct(block) {
  return multiplyMatrix(multiplyMatrix(DCT_MATRIX, block), DCT_MATRIX_TRANSPOSED);
}

/**
 * 反向 DCT：把紋理的份量加回像素。公式是 A 的轉置 x 係數 x A。
 * @param {Float64Array} coefficients - 64 個係數
 * @returns {Float64Array} 64 個像素（還沒加回 128）
 */
function inverseDct(coefficients) {
  return multiplyMatrix(multiplyMatrix(DCT_MATRIX_TRANSPOSED, coefficients), DCT_MATRIX);
}

/**
 * 從平面取出一個 8x8 方塊，每個值減 128，讓數字以 0 為中心。
 * 超出圖片的部分，重複使用最邊緣的值。
 * @param {Object} plane - 平面
 * @param {number} blockX - 第幾行方塊
 * @param {number} blockY - 第幾列方塊
 * @returns {Float64Array} 64 個值
 */
function takeBlock(plane, blockX, blockY) {
  const block = new Float64Array(64);
  for (let y = 0; y < 8; y = y + 1) {
    for (let x = 0; x < 8; x = x + 1) {
      const sourceX = Math.min(blockX * 8 + x, plane.width - 1);
      const sourceY = Math.min(blockY * 8 + y, plane.height - 1);
      block[y * 8 + x] = plane.samples[sourceY * plane.width + sourceX] - 128;
    }
  }
  return block;
}

/* ---------- 步驟 3：量化 ---------- */

/**
 * 依照品質放大或縮小量化表。品質 50 用原本的表，越低除數越大，越高除數越小。
 * @param {number[]} baseTable - 品質 50 的量化表
 * @param {number} quality - 品質，1 到 100
 * @returns {number[]} 64 個量化值
 */
function scaleQuantTable(baseTable, quality) {
  let percent = 200 - quality * 2;
  if (quality < 50) {
    percent = 5000 / quality;
  }
  const table = [];
  for (let i = 0; i < 64; i = i + 1) {
    const value = Math.floor((baseTable[i] * percent + 50) / 100);
    table.push(Math.max(1, Math.min(255, value))); // 除數不能是 0，而且只用 1 個 byte 存
  }
  return table;
}

/**
 * 對整個平面做 DCT 與量化，結果存在 plane.levels，每 64 格是一個方塊。
 * @param {Object} plane - 平面
 * @param {number[]} quantTable - 量化表
 */
function quantizePlane(plane, quantTable) {
  plane.levels = new Int16Array(plane.blocksPerRow * plane.blockRows * 64);
  let start = 0;
  for (let blockY = 0; blockY < plane.blockRows; blockY = blockY + 1) {
    for (let blockX = 0; blockX < plane.blocksPerRow; blockX = blockX + 1) {
      const coefficients = forwardDct(takeBlock(plane, blockX, blockY));
      for (let k = 0; k < 64; k = k + 1) {
        const position = ZIGZAG_ORDER[k];
        // 失真就發生在這一行：四捨五入丟掉的小數，解壓縮時救不回來
        plane.levels[start + k] = Math.round(coefficients[position] / quantTable[position]);
      }
      start = start + 64;
    }
  }
}

/* ---------- 步驟 4：熵編碼 ---------- */

/**
 * 依照檔案規定的順序走過所有方塊：一個編碼單位接一個，單位裡面先亮度再顏色。
 * @param {Object} job - 目前的工作。writer 是 null 時只數次數，否則寫出位元
 * @param {Object[]} planes - 所有平面
 * @param {Object} layout - 編碼單位的數量
 */
function writeAllBlocks(job, planes, layout) {
  const previousDc = [0, 0, 0]; // 每個平面前一個方塊的平均亮度
  for (let unitY = 0; unitY < layout.unitRows; unitY = unitY + 1) {
    for (let unitX = 0; unitX < layout.unitsPerRow; unitX = unitX + 1) {
      for (let i = 0; i < planes.length; i = i + 1) {
        const plane = planes[i];
        for (let y = 0; y < plane.scale; y = y + 1) {
          for (let x = 0; x < plane.scale; x = x + 1) {
            const blockX = unitX * plane.scale + x;
            const blockY = unitY * plane.scale + y;
            const start = (blockY * plane.blocksPerRow + blockX) * 64;
            writeBlock(job, plane, start, previousDc[i]);
            previousDc[i] = plane.levels[start];
          }
        }
      }
    }
  }
}

/**
 * 把一個方塊的 64 個整數變成符號。
 * @param {Object} job - 目前的工作
 * @param {Object} plane - 平面
 * @param {number} start - 這個方塊從 levels 的第幾格開始
 * @param {number} previousDc - 前一個方塊的平均亮度
 */
function writeBlock(job, plane, start, previousDc) {
  const dcTable = plane.tableId * 2;
  const acTable = plane.tableId * 2 + 1;

  // DC 是平均亮度。相鄰方塊很接近，所以只存和前一塊的差
  const difference = plane.levels[start] - previousDc;
  const dcSize = countBits(difference);
  writeJpegSymbol(job, dcTable, dcSize);
  writeSignedValue(job, difference, dcSize);

  // AC 是紋理。大部分是 0，所以記「前面有幾個 0」加上「這個數字」
  let zeroCount = 0;
  for (let k = 1; k < 64; k = k + 1) {
    const level = plane.levels[start + k];
    if (level === 0) {
      zeroCount = zeroCount + 1;
    } else {
      while (zeroCount >= 16) {
        writeJpegSymbol(job, acTable, SIXTEEN_ZEROS);
        zeroCount = zeroCount - 16;
      }
      const size = countBits(level);
      writeJpegSymbol(job, acTable, zeroCount * 16 + size);
      writeSignedValue(job, level, size);
      zeroCount = 0;
    }
  }
  if (zeroCount > 0) {
    writeJpegSymbol(job, acTable, END_OF_BLOCK);
  }
}

/**
 * 處理一個符號：第一趟把次數加 1，第二趟寫出它的霍夫曼代碼。
 * @param {Object} job - 目前的工作
 * @param {number} tableIndex - 使用第幾張霍夫曼表
 * @param {number} symbol - 符號
 */
function writeJpegSymbol(job, tableIndex, symbol) {
  if (job.writer === null) {
    job.frequencies[tableIndex][symbol] = job.frequencies[tableIndex][symbol] + 1;
  } else {
    writeBitsFromHigh(job.writer, job.codes[tableIndex][symbol], job.lengths[tableIndex][symbol]);
  }
}

/**
 * 寫出數字本身。負數加上 2 的 size 次方再減 1，例如 -5 用 3 個位元存成 010。
 * @param {Object} job - 目前的工作
 * @param {number} value - 整數
 * @param {number} size - 用幾個位元
 */
function writeSignedValue(job, value, size) {
  if (job.writer === null) {
    return;
  }
  let stored = value;
  if (value < 0) {
    stored = value + Math.pow(2, size) - 1;
  }
  writeBitsFromHigh(job.writer, stored, size);
}

/**
 * 算出表示這個數字的絕對值需要幾個位元，例如 5 需要 3 個，0 需要 0 個。
 * @param {number} value - 整數
 * @returns {number} 位元數
 */
function countBits(value) {
  let rest = Math.abs(value);
  let count = 0;
  while (rest > 0) {
    rest = rest >> 1;
    count = count + 1;
  }
  return count;
}

/**
 * 決定 JPEG 的霍夫曼代碼長度，最長 16 個位元。
 * 保留符號要拿到最長的代碼，全部是 1 的代碼才會落在它身上。
 * @param {number[]} frequencies - 每個符號出現幾次
 * @returns {Uint8Array} 每個符號的代碼長度
 */
function buildJpegCodeLengths(frequencies) {
  frequencies[RESERVED_SYMBOL] = 1;
  const lengths = buildCodeLengths(frequencies, 16);
  const longest = findLargest(lengths);
  if (lengths[RESERVED_SYMBOL] < longest) {
    const other = lengths.indexOf(longest);
    lengths[other] = lengths[RESERVED_SYMBOL];
    lengths[RESERVED_SYMBOL] = longest;
  }
  return lengths;
}

/**
 * 在資料裡的 0xff 後面補一個 0。0xff 是 JPEG 標記的開頭，補 0 才不會被誤認。
 * @param {Uint8Array} data - 壓縮後的資料
 * @returns {Uint8Array} 補好的資料
 */
function protectMarkers(data) {
  const result = [];
  for (let i = 0; i < data.length; i = i + 1) {
    result.push(data[i]);
    if (data[i] === 0xff) {
      result.push(0);
    }
  }
  return Uint8Array.from(result);
}

/* ---------- 檔頭 ---------- */

/**
 * 組出檔頭：圖片大小、量化表與霍夫曼表，解壓縮時需要這些資料。
 * @param {Object} image - 圖片
 * @param {Object[]} planes - 所有平面
 * @param {number[][]} quantTables - 量化表
 * @param {Uint8Array[]} codeLengths - 每張霍夫曼表的代碼長度
 * @returns {Uint8Array} 檔頭
 */
function buildJpegHeader(image, planes, quantTables, codeLengths) {
  const parts = [[0xff, 0xd8]]; // 檔案開始
  parts.push(jpegSegment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])); // JFIF

  for (let id = 0; id < quantTables.length; id = id + 1) {
    const content = [id];
    for (let k = 0; k < 64; k = k + 1) {
      content.push(quantTables[id][ZIGZAG_ORDER[k]]);
    }
    parts.push(jpegSegment(0xdb, content));
  }

  // 圖片大小，以及每個平面的縮小比例與量化表
  let frame = [8].concat(numberToBytes(image.height, 2), numberToBytes(image.width, 2), [planes.length]);
  for (let i = 0; i < planes.length; i = i + 1) {
    frame = frame.concat([i + 1, planes[i].scale * 16 + planes[i].scale, planes[i].tableId]);
  }
  parts.push(jpegSegment(0xc0, frame));

  for (let i = 0; i < codeLengths.length; i = i + 1) {
    parts.push(jpegSegment(0xc4, describeHuffmanTable(i, codeLengths[i])));
  }

  // 每個平面使用哪一張霍夫曼表。後面緊接著就是壓縮資料
  let scan = [planes.length];
  for (let i = 0; i < planes.length; i = i + 1) {
    scan = scan.concat([i + 1, planes[i].tableId * 16 + planes[i].tableId]);
  }
  parts.push(jpegSegment(0xda, scan.concat([0, 63, 0])));
  return joinBytes(parts);
}

/**
 * 組出一段檔頭：標記、長度、內容。
 * @param {number} marker - 標記的代號
 * @param {number[]} content - 內容
 * @returns {number[]} 完整的一段
 */
function jpegSegment(marker, content) {
  return [0xff, marker].concat(numberToBytes(content.length + 2, 2), content);
}

/**
 * 把霍夫曼表寫成檔案的格式：每種長度有幾個代碼，接著是依序排列的符號。
 * @param {number} index - 第幾張表，偶數是 DC，奇數是 AC
 * @param {Uint8Array} lengths - 每個符號的代碼長度
 * @returns {number[]} 表格內容
 */
function describeHuffmanTable(index, lengths) {
  const table = createDecodeTable(lengths.slice(0, RESERVED_SYMBOL));
  const isAc = index % 2;
  const tableId = Math.floor(index / 2);
  const content = [isAc * 16 + tableId];
  for (let length = 1; length <= 16; length = length + 1) {
    if (length < table.counts.length) {
      content.push(table.counts[length]);
    } else {
      content.push(0);
    }
  }
  return content.concat(table.symbols);
}

/* ---------- 解壓縮：主流程 ---------- */

/**
 * 解開一個 .jpg 檔。
 * @param {Uint8Array} bytes - 檔案內容
 * @returns {Object} 還原後的圖片，格式見 createImage
 */
function decodeJpeg(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error("這不是 JPEG 檔。");
  }
  const state = { quantTables: [], dcTables: [], acTables: [], frame: null, restartInterval: 0 };

  let position = 2;
  while (position < bytes.length) {
    if (bytes[position] !== 0xff) {
      throw new Error("JPEG 檔損壞，找不到下一個標記。");
    }
    const marker = bytes[position + 1];
    if (marker === 0xff) {
      position = position + 1; // 標記前面可以有多餘的 0xff
    } else {
      const start = position + 4;
      const end = position + 2 + bytesToNumber(bytes, position + 2, 2);
      if (marker === 0xda) {
        readScanHeader(bytes, start, state);
        readAllBlocks(bytes, end, state);
        return mergePlanes(state.frame);
      }
      readJpegSegment(marker, bytes, start, end, state);
      position = end;
    }
  }
  throw new Error("JPEG 檔不完整，沒有圖片資料。");
}

/**
 * 依照標記讀取一段檔頭。用不到的標記（例如拍攝資訊）直接略過。
 * @param {number} marker - 標記的代號
 * @param {Uint8Array} bytes - 檔案內容
 * @param {number} start - 內容的開頭
 * @param {number} end - 內容的結尾
 * @param {Object} state - 目前讀到的資料
 */
function readJpegSegment(marker, bytes, start, end, state) {
  if (marker === 0xdb) {
    readQuantTables(bytes, start, end, state);
  } else if (marker === 0xc4) {
    readHuffmanTables(bytes, start, end, state);
  } else if (marker === 0xc0 || marker === 0xc1) {
    state.frame = readFrameHeader(bytes, start);
  } else if (marker === 0xdd) {
    state.restartInterval = bytesToNumber(bytes, start, 2);
  } else if (marker === 0xc2) {
    throw new Error("這是漸進式（Progressive）JPEG，目前只能解開一般的 Baseline JPEG。");
  } else if (marker > 0xc2 && marker <= 0xcf && marker !== 0xc8 && marker !== 0xcc) {
    throw new Error("這個 JPEG 使用較少見的編碼方式，目前無法解開。");
  }
}

/**
 * 讀取量化表，並從 Zigzag 順序放回原本的位置。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {number} start - 內容的開頭
 * @param {number} end - 內容的結尾
 * @param {Object} state - 目前讀到的資料
 */
function readQuantTables(bytes, start, end, state) {
  let position = start;
  while (position < end) {
    const valueSize = (bytes[position] >> 4) + 1; // 每個量化值占 1 或 2 個 byte
    const id = bytes[position] & 15;
    position = position + 1;
    const table = new Array(64).fill(0);
    for (let k = 0; k < 64; k = k + 1) {
      table[ZIGZAG_ORDER[k]] = bytesToNumber(bytes, position, valueSize);
      position = position + valueSize;
    }
    state.quantTables[id] = table;
  }
}

/**
 * 讀取霍夫曼表。格式和 describeHuffmanTable 寫出的相同。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {number} start - 內容的開頭
 * @param {number} end - 內容的結尾
 * @param {Object} state - 目前讀到的資料
 */
function readHuffmanTables(bytes, start, end, state) {
  let position = start;
  while (position < end) {
    const isAc = bytes[position] >> 4;
    const id = bytes[position] & 15;
    const counts = [0];
    let symbolCount = 0;
    for (let length = 1; length <= 16; length = length + 1) {
      counts.push(bytes[position + length]);
      symbolCount = symbolCount + bytes[position + length];
    }
    position = position + 17;
    const table = { counts: counts, symbols: Array.from(bytes.slice(position, position + symbolCount)) };
    position = position + symbolCount;
    if (isAc === 1) {
      state.acTables[id] = table;
    } else {
      state.dcTables[id] = table;
    }
  }
}

/**
 * 讀取圖片大小與每個平面的資料，並準備好存放像素的空間。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {number} start - 內容的開頭
 * @returns {Object} 圖片大小、編碼單位的數量與所有平面
 */
function readFrameHeader(bytes, start) {
  const planeCount = bytes[start + 5];
  if (bytes[start] !== 8 || (planeCount !== 1 && planeCount !== 3)) {
    throw new Error("目前只能解開 8 位元的灰階或彩色 JPEG。");
  }
  const frame = {
    height: bytesToNumber(bytes, start + 1, 2),
    width: bytesToNumber(bytes, start + 3, 2),
    planes: [],
    largestX: 1, // 所有平面中最大的倍率
    largestY: 1
  };
  if (frame.width === 0 || frame.height === 0) {
    throw new Error("JPEG 檔損壞，圖片大小是 0。");
  }

  for (let i = 0; i < planeCount; i = i + 1) {
    const at = start + 6 + i * 3;
    const plane = {
      id: bytes[at],
      scaleX: bytes[at + 1] >> 4,
      scaleY: bytes[at + 1] & 15,
      quantId: bytes[at + 2],
      dcId: 0,
      acId: 0,
      previousDc: 0,
      width: 0,
      samples: null
    };
    if (planeCount === 1) { // 只有一個平面時，縮小比例沒有意義
      plane.scaleX = 1;
      plane.scaleY = 1;
    }
    frame.largestX = Math.max(frame.largestX, plane.scaleX);
    frame.largestY = Math.max(frame.largestY, plane.scaleY);
    frame.planes.push(plane);
  }

  frame.unitsPerRow = Math.ceil(frame.width / (frame.largestX * 8));
  frame.unitRows = Math.ceil(frame.height / (frame.largestY * 8));
  for (let i = 0; i < planeCount; i = i + 1) {
    const plane = frame.planes[i];
    plane.width = frame.unitsPerRow * plane.scaleX * 8;
    plane.samples = new Uint8ClampedArray(plane.width * frame.unitRows * plane.scaleY * 8);
  }
  return frame;
}

/**
 * 讀取每個平面要用哪一張霍夫曼表，並確認需要的表格都有。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {number} start - 內容的開頭
 * @param {Object} state - 目前讀到的資料
 */
function readScanHeader(bytes, start, state) {
  if (state.frame === null || bytes[start] !== state.frame.planes.length) {
    throw new Error("目前無法解開這種排列方式的 JPEG。");
  }
  for (let i = 0; i < state.frame.planes.length; i = i + 1) {
    const plane = state.frame.planes[i];
    const tables = bytes[start + 2 + i * 2];
    plane.dcId = tables >> 4;
    plane.acId = tables & 15;
    if (state.quantTables[plane.quantId] === undefined ||
        state.dcTables[plane.dcId] === undefined ||
        state.acTables[plane.acId] === undefined) {
      throw new Error("JPEG 檔不完整，缺少量化表或霍夫曼表。");
    }
  }
}

/* ---------- 解壓縮：還原方塊 ---------- */

/**
 * 解開所有方塊，把像素存進每個平面。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {number} start - 壓縮資料的開頭
 * @param {Object} state - 目前讀到的資料
 */
function readAllBlocks(bytes, start, state) {
  const frame = state.frame;
  const sections = splitScanData(bytes, start);
  const unitCount = frame.unitsPerRow * frame.unitRows;
  let section = 0;
  let reader = createBitReader(sections[0], true);

  for (let unit = 0; unit < unitCount; unit = unit + 1) {
    // 有些檔案會每隔幾個單位重新開始，前一塊的平均亮度也要歸零
    if (state.restartInterval > 0 && unit > 0 && unit % state.restartInterval === 0) {
      section = section + 1;
      if (section >= sections.length) {
        throw new Error("JPEG 檔不完整，資料提早結束。");
      }
      reader = createBitReader(sections[section], true);
      for (let i = 0; i < frame.planes.length; i = i + 1) {
        frame.planes[i].previousDc = 0;
      }
    }
    readUnit(reader, state, unit % frame.unitsPerRow, Math.floor(unit / frame.unitsPerRow));
  }
}

/**
 * 解開一個編碼單位裡的所有方塊。
 * @param {Object} reader - 讀取器
 * @param {Object} state - 目前讀到的資料
 * @param {number} unitX - 第幾行編碼單位
 * @param {number} unitY - 第幾列編碼單位
 */
function readUnit(reader, state, unitX, unitY) {
  for (let i = 0; i < state.frame.planes.length; i = i + 1) {
    const plane = state.frame.planes[i];
    for (let y = 0; y < plane.scaleY; y = y + 1) {
      for (let x = 0; x < plane.scaleX; x = x + 1) {
        // 熵解碼 -> 反量化 -> 反 DCT
        const coefficients = readBlock(reader, state, plane);
        const block = inverseDct(coefficients);
        const left = (unitX * plane.scaleX + x) * 8;
        const top = (unitY * plane.scaleY + y) * 8;
        putBlock(plane, block, left, top);
      }
    }
  }
}

/**
 * 讀出一個方塊的 64 個整數，並乘回量化值。
 * @param {Object} reader - 讀取器
 * @param {Object} state - 目前讀到的資料
 * @param {Object} plane - 平面
 * @returns {Float64Array} 還原的 64 個係數
 */
function readBlock(reader, state, plane) {
  const coefficients = new Float64Array(64);
  const quantTable = state.quantTables[plane.quantId];

  const dcSize = readSymbol(reader, state.dcTables[plane.dcId]);
  plane.previousDc = plane.previousDc + readSignedValue(reader, dcSize);
  coefficients[0] = plane.previousDc * quantTable[0];

  let k = 1;
  while (k < 64) {
    const symbol = readSymbol(reader, state.acTables[plane.acId]);
    if (symbol === END_OF_BLOCK) {
      return coefficients;
    }
    const zeroCount = symbol >> 4;
    const size = symbol & 15;
    k = k + zeroCount;
    if (k > 63) {
      throw new Error("JPEG 檔損壞，方塊裡的資料太多。");
    }
    const position = ZIGZAG_ORDER[k];
    coefficients[position] = readSignedValue(reader, size) * quantTable[position];
    k = k + 1;
  }
  return coefficients;
}

/**
 * 讀出帶正負號的數字，是 writeSignedValue 的相反。第一個位元是 0 代表負數。
 * @param {Object} reader - 讀取器
 * @param {number} size - 有幾個位元
 * @returns {number} 整數
 */
function readSignedValue(reader, size) {
  if (size === 0) {
    return 0;
  }
  const stored = readBitsFromHigh(reader, size);
  if (stored < Math.pow(2, size - 1)) {
    return stored - Math.pow(2, size) + 1;
  }
  return stored;
}

/**
 * 把還原的方塊加回 128，存進平面。超出 0 到 255 時會自動修正。
 * @param {Object} plane - 平面
 * @param {Float64Array} block - 64 個像素
 * @param {number} left - 方塊左邊的位置
 * @param {number} top - 方塊上面的位置
 */
function putBlock(plane, block, left, top) {
  for (let y = 0; y < 8; y = y + 1) {
    for (let x = 0; x < 8; x = x + 1) {
      plane.samples[(top + y) * plane.width + left + x] = block[y * 8 + x] + 128;
    }
  }
}

/**
 * 取出壓縮資料：拿掉 0xff 後面補的 0，並在「重新開始」的標記切開。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {number} start - 壓縮資料的開頭
 * @returns {Uint8Array[]} 切開的資料，大部分的檔案只有一段
 */
function splitScanData(bytes, start) {
  const sections = [];
  let current = [];
  let position = start;
  while (position < bytes.length) {
    const next = bytes[position + 1];
    if (bytes[position] !== 0xff) {
      current.push(bytes[position]);
      position = position + 1;
    } else if (next === 0) {
      current.push(0xff);
      position = position + 2;
    } else if (next >= 0xd0 && next <= 0xd7) {
      sections.push(Uint8Array.from(current));
      current = [];
      position = position + 2;
    } else {
      break; // 遇到其他標記，代表資料結束
    }
  }
  sections.push(Uint8Array.from(current));
  return sections;
}

/**
 * 把平面合回圖片。縮小過的顏色，讓附近的像素共用同一個值。
 * @param {Object} frame - 圖片大小與所有平面
 * @returns {Object} 圖片
 */
function mergePlanes(frame) {
  const data = new Uint8ClampedArray(frame.width * frame.height * 4);
  let to = 0;
  for (let y = 0; y < frame.height; y = y + 1) {
    for (let x = 0; x < frame.width; x = x + 1) {
      const luma = takeSample(frame, 0, x, y);
      if (frame.planes.length === 1) {
        data[to] = luma;
        data[to + 1] = luma;
        data[to + 2] = luma;
      } else {
        const blue = takeSample(frame, 1, x, y) - 128;
        const red = takeSample(frame, 2, x, y) - 128;
        data[to] = luma + 1.402 * red;
        data[to + 1] = luma - 0.344136 * blue - 0.714136 * red;
        data[to + 2] = luma + 1.772 * blue;
      }
      data[to + 3] = 255;
      to = to + 4;
    }
  }
  return createImage(frame.width, frame.height, data);
}

/**
 * 取出原圖位置 (x, y) 在某個平面上的值。
 * @param {Object} frame - 圖片大小與所有平面
 * @param {number} planeIndex - 第幾個平面
 * @param {number} x - 原圖的 x 座標
 * @param {number} y - 原圖的 y 座標
 * @returns {number} 平面上的值
 */
function takeSample(frame, planeIndex, x, y) {
  const plane = frame.planes[planeIndex];
  const planeX = Math.floor(x * plane.scaleX / frame.largestX);
  const planeY = Math.floor(y * plane.scaleY / frame.largestY);
  return plane.samples[planeY * plane.width + planeX];
}

/**
 * @file image-file.js - 圖片的讀取與存檔
 *
 * 不管使用者上傳哪一種格式，都先變成同樣的樣子：寬、高，以及每個像素的紅、綠、藍、透明度。
 * 後面的壓縮程式就只需要處理一種資料。
 *
 * 讀取的方式：
 *   JPG、WebP、AVIF、BMP  交給瀏覽器打開
 *   PNG                   使用 png.js 解開，解不開時才交給瀏覽器
 *   TIFF                  瀏覽器不支援，由這裡的 decodeTiff 讀取
 * 存檔的方式：解壓縮後的像素用 encodeBmp 存成 .bmp，內容沒有經過壓縮。
 */

/** 檔案開頭的特徵，用來判斷真正的格式。只看副檔名的話，改過檔名就會判斷錯誤。 */
const FILE_FORMATS = [
  { name: "JPEG", isSupported: true, start: 0, bytes: [0xff, 0xd8, 0xff] },
  { name: "PNG", isSupported: true, start: 0, bytes: [0x89, 0x50, 0x4e, 0x47] },
  { name: "BMP", isSupported: true, start: 0, bytes: [0x42, 0x4d] },
  { name: "TIFF", isSupported: true, start: 0, bytes: [0x49, 0x49, 42, 0] },
  { name: "TIFF", isSupported: true, start: 0, bytes: [0x4d, 0x4d, 0, 42] },
  { name: "WebP", isSupported: true, start: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
  { name: "AVIF", isSupported: true, start: 4, bytes: [0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69] },
  { name: "GIF", isSupported: false, start: 0, bytes: [0x47, 0x49, 0x46, 0x38] },
  { name: "HEIC", isSupported: false, start: 4, bytes: [0x66, 0x74, 0x79, 0x70] },
  { name: "PSD", isSupported: false, start: 0, bytes: [0x38, 0x42, 0x50, 0x53] },
  { name: "PDF", isSupported: false, start: 0, bytes: [0x25, 0x50, 0x44, 0x46] }
];

/** 圖片最多可以有幾個像素。太大時瀏覽器的記憶體會不夠。 */
const MAX_PIXELS = 40000000;

/* ---------- 圖片的共同格式 ---------- */

/**
 * 建立一張圖片，並檢查它是不是灰階、有沒有透明的部分。
 * @param {number} width - 寬度
 * @param {number} height - 高度
 * @param {Uint8ClampedArray} data - 每個像素 4 個值：紅、綠、藍、透明度
 * @returns {Object} { width, height, data, isGray, hasAlpha }
 */
function createImage(width, height, data) {
  let isGray = true;
  let hasAlpha = false;
  for (let i = 0; i < data.length; i = i + 4) {
    if (data[i] !== data[i + 1] || data[i] !== data[i + 2]) {
      isGray = false; // 紅、綠、藍不完全相同，就是彩色
    }
    if (data[i + 3] !== 255) {
      hasAlpha = true;
    }
  }
  return { width: width, height: height, data: data, isGray: isGray, hasAlpha: hasAlpha };
}

/**
 * 把透明的部分換成白色背景。JPEG 不能存透明度，壓縮前要先處理。
 * @param {Object} image - 圖片
 * @returns {Object} 沒有透明度的圖片
 */
function removeTransparency(image) {
  if (!image.hasAlpha) {
    return image;
  }
  const data = new Uint8ClampedArray(image.data.length);
  for (let i = 0; i < data.length; i = i + 4) {
    const alpha = image.data[i + 3] / 255;
    for (let c = 0; c < 3; c = c + 1) {
      data[i + c] = image.data[i + c] * alpha + 255 * (1 - alpha);
    }
    data[i + 3] = 255;
  }
  return createImage(image.width, image.height, data);
}

/**
 * 圖片完全不壓縮時，像素要占幾個 byte。灰階每個像素 1 個，彩色 3 個，有透明度 4 個。
 * @param {Object} image - 圖片
 * @returns {number} byte 數
 */
function countRawBytes(image) {
  const pixelCount = image.width * image.height;
  if (image.hasAlpha) {
    return pixelCount * 4;
  }
  if (image.isGray) {
    return pixelCount;
  }
  return pixelCount * 3;
}

/* ---------- 讀取圖片 ---------- */

/**
 * 從檔案開頭判斷格式。
 * @param {Uint8Array} bytes - 檔案內容
 * @returns {Object} { name, isSupported }，認不出來時 name 是空字串
 */
function detectFormat(bytes) {
  for (let i = 0; i < FILE_FORMATS.length; i = i + 1) {
    const format = FILE_FORMATS[i];
    let isMatch = true;
    for (let k = 0; k < format.bytes.length; k = k + 1) {
      if (bytes[format.start + k] !== format.bytes[k]) {
        isMatch = false;
      }
    }
    if (isMatch) {
      return { name: format.name, isSupported: format.isSupported };
    }
  }
  return { name: "", isSupported: false };
}

/**
 * 把檔案內容變成圖片。讀取需要時間，所以回傳 Promise，完成後才能拿到圖片。
 * @param {Uint8Array} bytes - 檔案內容
 * @returns {Promise} 成功時得到圖片，失敗時得到錯誤
 */
function readImage(bytes) {
  const format = detectFormat(bytes);
  if (format.name === "TIFF") {
    return new Promise(function (resolve) {
      resolve(decodeTiff(bytes));
    });
  }
  if (format.name === "PNG") {
    return new Promise(function (resolve) {
      resolve(decodePng(bytes));
    }).catch(function () {
      return readWithBrowser(bytes); // 例如 16 位元的 PNG
    });
  }
  return readWithBrowser(bytes);
}

/**
 * 請瀏覽器打開圖片，再從畫布取得像素。
 * @param {Uint8Array} bytes - 檔案內容
 * @returns {Promise} 成功時得到圖片
 */
function readWithBrowser(bytes) {
  // 不要讓瀏覽器調整顏色，才能拿到檔案裡原本的數值
  const options = { colorSpaceConversion: "none", premultiplyAlpha: "none" };
  return createImageBitmap(new Blob([bytes]), options).then(function (bitmap) {
    checkSize(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    return createImage(canvas.width, canvas.height, pixels.data);
  }, function () {
    throw new Error("瀏覽器打不開這張圖片，檔案可能已經損壞。");
  });
}

/**
 * 檢查圖片會不會太大。
 * @param {number} width - 寬度
 * @param {number} height - 高度
 */
function checkSize(width, height) {
  if (width * height > MAX_PIXELS) {
    throw new Error("圖片太大了，請使用 " + MAX_PIXELS / 1000000 + " 百萬像素以內的圖片。");
  }
}

/* ---------- 範例檔案 ---------- */

/** 讀取範例時先問伺服器檔案有沒有更新，避免用到瀏覽器暫存的舊檔案。 */
const CHECK_UPDATE = { cache: "no-cache" };

/**
 * 讀取一個範例資料夾的清單。清單在 samples/資料夾/list.txt，一行一個檔案。
 * 壓縮檔的後面可以加上逗號與原圖的檔名，解壓縮後才能和原圖比較。
 * @param {string} folder - "original" 原圖、"lossy" 失真壓縮檔、"lossless" 無失真壓縮檔
 * @returns {Promise} 成功時得到陣列，每一項是 { name: 檔名, originalName: 原圖的檔名，沒有寫時是空字串 }
 */
function loadSampleList(folder) {
  return fetch("samples/" + folder + "/list.txt", CHECK_UPDATE).then(function (response) {
    if (!response.ok) {
      throw new Error("找不到 samples/" + folder + "/list.txt。");
    }
    return response.text();
  }).then(function (text) {
    const samples = [];
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i = i + 1) {
      const parts = lines[i].split(",");
      const sample = { name: parts[0].trim(), originalName: "" };
      if (parts.length > 1) {
        sample.originalName = parts[1].trim();
      }
      if (sample.name !== "") {
        samples.push(sample);
      }
    }
    return samples;
  });
}

/**
 * 讀取一個範例檔案的內容。
 * @param {string} folder - 資料夾，和 loadSampleList 相同
 * @param {string} name - 檔名
 * @returns {Promise} 成功時得到 Uint8Array
 */
function loadSampleBytes(folder, name) {
  return fetch("samples/" + folder + "/" + encodeURIComponent(name), CHECK_UPDATE).then(function (response) {
    if (!response.ok) {
      throw new Error("找不到範例檔案 " + name + "。");
    }
    return response.arrayBuffer();
  }).then(function (buffer) {
    return new Uint8Array(buffer);
  });
}

/* ---------- 讀取 TIFF ---------- */

/**
 * 讀取一個 TIFF 檔，有很多頁時只取第一頁。
 * TIFF 把資訊寫成一格一格的「欄位」，每個欄位有編號，例如 256 是寬度、257 是高度。
 * @param {Uint8Array} bytes - 檔案內容
 * @returns {Object} 圖片
 */
function decodeTiff(bytes) {
  const isLittle = bytes[0] === 0x49; // 開頭是 II 代表數字的低位在前，MM 代表高位在前
  const fields = readTiffFields(bytes, isLittle);
  const width = takeField(fields, 256, 0);
  const height = takeField(fields, 257, 0);
  checkTiff(fields, width, height);

  const channels = takeField(fields, 277, 1);
  const rowsPerStrip = Math.min(takeField(fields, 278, height), height);
  const rowSize = width * channels;
  const samples = new Uint8Array(rowSize * height);

  // 圖片橫切成好幾段，每一段分開存放
  const offsets = fields[273];
  const sizes = fields[279];
  for (let i = 0; i < offsets.length; i = i + 1) {
    const firstRow = i * rowsPerStrip;
    const rowCount = Math.min(rowsPerStrip, height - firstRow);
    if (rowCount > 0) {
      const packed = bytes.subarray(offsets[i], offsets[i] + sizes[i]);
      const strip = unpackTiffStrip(packed, takeField(fields, 259, 1), rowSize * rowCount);
      if (takeField(fields, 317, 1) === 2) {
        undoTiffPrediction(strip, rowSize, rowCount, channels);
      }
      samples.set(strip, firstRow * rowSize);
    }
  }
  return createImage(width, height, expandTiffSamples(samples, fields, width * height, channels));
}

/**
 * 組成一個數字。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {number} start - 從第幾個 byte 開始
 * @param {number} count - 有幾個 byte
 * @param {boolean} isLittle - 低位是不是在前面
 * @returns {number} 數字
 */
function readTiffNumber(bytes, start, count, isLittle) {
  if (!isLittle) {
    return bytesToNumber(bytes, start, count);
  }
  let value = 0;
  for (let i = count - 1; i >= 0; i = i - 1) {
    value = value * 256 + bytes[start + i];
  }
  return value;
}

/**
 * 讀出第一頁的所有欄位。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {boolean} isLittle - 低位是不是在前面
 * @returns {Object} fields[編號] 是這個欄位的數字陣列
 */
function readTiffFields(bytes, isLittle) {
  const fields = {};
  const start = readTiffNumber(bytes, 4, 4, isLittle);
  const fieldCount = readTiffNumber(bytes, start, 2, isLittle);
  for (let i = 0; i < fieldCount; i = i + 1) {
    const at = start + 2 + i * 12;
    const id = readTiffNumber(bytes, at, 2, isLittle);
    const type = readTiffNumber(bytes, at + 2, 2, isLittle);
    const count = readTiffNumber(bytes, at + 4, 4, isLittle);

    let size = 0; // 每個數字占幾個 byte，只處理會用到的三種
    if (type === 1) {
      size = 1;
    } else if (type === 3) {
      size = 2;
    } else if (type === 4) {
      size = 4;
    }

    if (size > 0) {
      let from = at + 8;
      if (count * size > 4) { // 放不進欄位時，欄位裡記的是資料的位置
        from = readTiffNumber(bytes, at + 8, 4, isLittle);
      }
      const values = [];
      for (let k = 0; k < count && from + k * size < bytes.length; k = k + 1) {
        values.push(readTiffNumber(bytes, from + k * size, size, isLittle));
      }
      fields[id] = values;
    }
  }
  return fields;
}

/**
 * 取出欄位的第一個數字，沒有這個欄位時使用預設值。
 * @param {Object} fields - 所有欄位
 * @param {number} id - 欄位編號
 * @param {number} defaultValue - 預設值
 * @returns {number} 數字
 */
function takeField(fields, id, defaultValue) {
  if (fields[id] === undefined || fields[id].length === 0) {
    return defaultValue;
  }
  return fields[id][0];
}

/**
 * 檢查這個 TIFF 能不能讀取，不能時說明原因。
 * @param {Object} fields - 所有欄位
 * @param {number} width - 寬度
 * @param {number} height - 高度
 */
function checkTiff(fields, width, height) {
  if (width === 0 || height === 0) {
    throw new Error("TIFF 檔損壞，讀不到圖片大小。");
  }
  checkSize(width, height);
  let bits = [1]; // 沒有寫位元數時，標準規定是 1 位元
  if (fields[258] !== undefined) {
    bits = fields[258];
  }
  for (let i = 0; i < bits.length; i = i + 1) {
    if (bits[i] !== 8) {
      throw new Error("目前只能讀取每個顏色 8 位元的 TIFF，這個檔案是 " + bits[i] + " 位元。");
    }
  }
  if (takeField(fields, 262, 1) > 3) {
    throw new Error("目前只能讀取灰階、RGB 或調色盤的 TIFF，不支援 CMYK 等色彩。");
  }
  if (takeField(fields, 284, 1) !== 1 && takeField(fields, 277, 1) > 1) {
    throw new Error("目前無法讀取把每個顏色分開存放的 TIFF。");
  }
  if (fields[273] === undefined || fields[279] === undefined) {
    throw new Error("目前無法讀取切成方格存放的 TIFF。");
  }
}

/**
 * 解開 TIFF 的一段資料。
 * @param {Uint8Array} packed - 這一段的資料
 * @param {number} method - 壓縮方法：1 沒有壓縮、5 LZW、8 與 32946 Deflate、32773 PackBits
 * @param {number} size - 解開後應該有幾個 byte
 * @returns {Uint8Array} 解開的資料
 */
function unpackTiffStrip(packed, method, size) {
  let data;
  if (method === 1) {
    data = packed;
  } else if (method === 5) {
    data = unpackLzw(packed, size);
  } else if (method === 8 || method === 32946) {
    data = inflate(packed);
  } else if (method === 32773) {
    data = unpackPackBits(packed, size);
  } else {
    throw new Error("目前無法讀取使用這種壓縮方法的 TIFF（代號 " + method + "）。");
  }
  if (data.length < size) {
    throw new Error("TIFF 檔不完整，像素數量不足。");
  }
  return data.slice(0, size);
}

/**
 * 解開 PackBits：開頭的數字代表「接下來照抄幾個」或「同一個值重複幾次」。
 * @param {Uint8Array} packed - 壓縮資料
 * @param {number} size - 解開後應該有幾個 byte
 * @returns {Uint8Array} 解開的資料
 */
function unpackPackBits(packed, size) {
  const output = createBitWriter(true);
  let position = 0;
  while (output.length < size && position < packed.length) {
    const code = packed[position];
    position = position + 1;
    if (code < 128) {
      for (let i = 0; i <= code; i = i + 1) {
        writeByte(output, packed[position]);
        position = position + 1;
      }
    } else if (code > 128) {
      for (let i = 0; i < 257 - code; i = i + 1) {
        writeByte(output, packed[position]);
      }
      position = position + 1;
    }
  }
  return output.bytes.slice(0, output.length);
}

/**
 * 解開 LZW：邊讀邊建立字典，每個代碼代表字典裡的一段內容。
 * 字典的每一項都是結果裡連續的一段，所以只要記住它從哪裡開始、有多長。
 * @param {Uint8Array} packed - 壓縮資料
 * @param {number} size - 解開後應該有幾個 byte
 * @returns {Uint8Array} 解開的資料
 */
function unpackLzw(packed, size) {
  const reader = createBitReader(packed, true);
  const output = createBitWriter(true);
  const starts = [];
  const lengths = [];
  let nextCode = 258; // 0 到 255 是一般的 byte，256 是清空字典，257 是結束
  let codeSize = 9;
  let previousStart = -1;
  let previousLength = 0;

  while (output.length < size) {
    const code = readBitsFromHigh(reader, codeSize);
    if (code === 257) {
      break;
    }
    if (code === 256) {
      nextCode = 258;
      codeSize = 9;
      previousStart = -1;
    } else {
      const start = output.length;
      if (code < 256) {
        writeByte(output, code);
      } else if (code < nextCode) {
        copyWithin(output, starts[code], lengths[code]);
      } else if (code === nextCode && previousStart >= 0) {
        copyWithin(output, previousStart, previousLength + 1);
      } else {
        throw new Error("TIFF 檔損壞，出現不存在的 LZW 代碼。");
      }

      // 新的一項 = 上一段內容 + 這一段的第一個 byte
      if (previousStart >= 0 && nextCode < 4096) {
        starts[nextCode] = previousStart;
        lengths[nextCode] = previousLength + 1;
        nextCode = nextCode + 1;
      }
      if (nextCode >= Math.pow(2, codeSize) - 1 && codeSize < 12) {
        codeSize = codeSize + 1; // 字典變大，代碼需要更多位元
      }
      previousStart = start;
      previousLength = output.length - start;
    }
  }
  return output.bytes.slice(0, output.length);
}

/**
 * 從已經解開的結果中，複製一段接到最後面。
 * @param {Object} output - 存放結果的寫入器
 * @param {number} start - 從第幾個 byte 開始
 * @param {number} length - 複製幾個 byte
 */
function copyWithin(output, start, length) {
  for (let i = 0; i < length; i = i + 1) {
    writeByte(output, output.bytes[start + i]);
  }
}

/**
 * 倒回 TIFF 的預測：每個值加上左邊像素的值。
 * @param {Uint8Array} strip - 一段資料，會直接改變
 * @param {number} rowSize - 一列有幾個值
 * @param {number} rowCount - 有幾列
 * @param {number} channels - 每個像素有幾個值
 */
function undoTiffPrediction(strip, rowSize, rowCount, channels) {
  for (let y = 0; y < rowCount; y = y + 1) {
    for (let x = channels; x < rowSize; x = x + 1) {
      const at = y * rowSize + x;
      strip[at] = strip[at] + strip[at - channels];
    }
  }
}

/**
 * 把 TIFF 的值補成 RGBA。
 * @param {Uint8Array} samples - 依序排列的值
 * @param {Object} fields - 所有欄位
 * @param {number} pixelCount - 像素數量
 * @param {number} channels - 每個像素有幾個值
 * @returns {Uint8ClampedArray} RGBA 像素
 */
function expandTiffSamples(samples, fields, pixelCount, channels) {
  const colorKind = takeField(fields, 262, 1); // 0 灰階（0 是白色）、1 灰階、2 彩色、3 調色盤
  const palette = fields[320];
  const hasAlpha = takeField(fields, 338, 0) === 2;
  const data = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i = i + 1) {
    const from = i * channels;
    const to = i * 4;
    const value = samples[from];
    if (colorKind === 2) {
      data[to] = value;
      data[to + 1] = samples[from + 1];
      data[to + 2] = samples[from + 2];
    } else if (colorKind === 3) {
      // 調色盤先放全部的紅色，再放綠色、藍色，每個值是 16 位元，取前 8 位元
      const colorCount = palette.length / 3;
      data[to] = palette[value] >> 8;
      data[to + 1] = palette[colorCount + value] >> 8;
      data[to + 2] = palette[colorCount * 2 + value] >> 8;
    } else {
      let gray = value;
      if (colorKind === 0) {
        gray = 255 - value;
      }
      data[to] = gray;
      data[to + 1] = gray;
      data[to + 2] = gray;
    }
    data[to + 3] = 255;
    if (hasAlpha) {
      data[to + 3] = samples[from + channels - 1];
    }
  }
  return data;
}

/* ---------- 存成 BMP ---------- */

/**
 * 把圖片存成 BMP，像素完全不壓縮。
 * 灰階每個像素存 1 個 byte，彩色存 3 個，有透明度存 4 個。
 * @param {Object} image - 圖片
 * @returns {Uint8Array} 檔案內容
 */
function encodeBmp(image) {
  let channels = 3;
  let palette = [];
  let extraHeader = [];
  let method = 0;
  if (image.hasAlpha) {
    // 要另外說明紅、綠、藍、透明度各放在哪裡
    channels = 4;
    method = 3;
    extraHeader = [0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 255, 0x42, 0x47, 0x52, 0x73]
      .concat(new Array(48).fill(0));
  } else if (image.isGray) {
    channels = 1;
    for (let i = 0; i < 256; i = i + 1) {
      palette = palette.concat([i, i, i, 0]); // 編號 i 的顏色就是亮度 i
    }
  }

  // 每一列的長度必須是 4 的倍數，不夠時後面補 0
  const rowSize = Math.ceil(image.width * channels / 4) * 4;
  const headerSize = 54 + extraHeader.length + palette.length;
  const pixels = new Uint8Array(rowSize * image.height);
  for (let y = 0; y < image.height; y = y + 1) {
    const rowStart = (image.height - 1 - y) * rowSize; // BMP 從最下面一列開始存
    for (let x = 0; x < image.width; x = x + 1) {
      const from = (y * image.width + x) * 4;
      const to = rowStart + x * channels;
      if (channels === 1) {
        pixels[to] = image.data[from];
      } else {
        pixels[to] = image.data[from + 2]; // 順序是藍、綠、紅
        pixels[to + 1] = image.data[from + 1];
        pixels[to + 2] = image.data[from];
        if (channels === 4) {
          pixels[to + 3] = image.data[from + 3];
        }
      }
    }
  }

  return joinBytes([
    [0x42, 0x4d], bmpNumber(headerSize + pixels.length, 4), [0, 0, 0, 0], bmpNumber(headerSize, 4),
    bmpNumber(40 + extraHeader.length, 4), bmpNumber(image.width, 4), bmpNumber(image.height, 4),
    [1, 0], bmpNumber(channels * 8, 2), bmpNumber(method, 4), bmpNumber(pixels.length, 4),
    bmpNumber(2835, 4), bmpNumber(2835, 4), bmpNumber(palette.length / 4, 4), [0, 0, 0, 0],
    extraHeader, palette, pixels
  ]);
}

/**
 * 把數字拆成幾個 byte，低位在前。BMP 使用這種順序。
 * @param {number} value - 0 以上的整數
 * @param {number} count - 要拆成幾個 byte
 * @returns {number[]} 拆好的 byte
 */
function bmpNumber(value, count) {
  return numberToBytes(value, count).reverse();
}

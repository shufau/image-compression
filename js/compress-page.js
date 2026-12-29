/**
 * @file compress-page.js - 「壓縮」畫面，失真與無失真共用
 *
 * 流程：選範例圖或上傳 -> 左邊顯示原圖 -> 按下開始壓縮 -> 下方顯示數值、兩張圖的比較與步驟。
 * 失真的數值要解壓縮後才算得出來，所以壓縮完會馬上把壓縮檔解開，再和原圖比較。
 */

/** 這個畫面目前的狀態。 */
const compressState = {
  image: null,      // 目前的圖片
  fileName: "",     // 檔名
  fileSize: 0,      // 原檔案大小
  formatName: "",   // 原檔案的格式
  sampleName: "",   // 選的是哪一張範例圖，自行上傳時是空字串
  results: { lossy: null, lossless: null } // 兩種方法各自的結果，還沒壓縮時是 null
};

/* ---------- 設定與選擇圖片 ---------- */

/**
 * 設定這個畫面的按鈕，網站啟動時執行一次。
 */
function setupCompressPage() {
  setupPictures("compress", ["before", "after"]);
  setupFileButton("compress-upload", "compress-file", loadUploadedPicture);
  byId("compress-start").addEventListener("click", startCompression);
  byId("quality").addEventListener("input", function () {
    setText("quality-value", byId("quality").value);
  });
  byId("download-compressed").addEventListener("click", function () {
    const result = compressState.results[currentMethod()];
    saveFile(result.bytes, result.fileName);
  });
  byId("send-to-decompress").addEventListener("click", function () {
    const method = currentMethod();
    const result = compressState.results[method];
    const original = {
      image: result.source,
      name: compressState.fileName,
      size: compressState.fileSize,
      formatName: compressState.formatName
    };
    loadPackedFile(method, result.bytes, result.fileName, original, "");
    location.hash = method + "-decompress";
    window.scrollTo(0, 0);
  });
  setupSamples("original", "compress-samples", function (bytes, sample) {
    loadPicture(bytes, sample.name, sample.name);
  });
}

/**
 * 載入使用者上傳的圖片。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {string} name - 檔名
 */
function loadUploadedPicture(bytes, name) {
  loadPicture(bytes, name, "");
}

/**
 * 載入一張圖片，並清掉上一張的結果。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {string} name - 檔名
 * @param {string} sampleName - 範例圖的名稱，自行上傳時是空字串
 */
function loadPicture(bytes, name, sampleName) {
  if (!checkFormat(bytes, name)) {
    return;
  }
  readImage(bytes).then(function (image) {
    compressState.image = image;
    compressState.fileName = name;
    compressState.fileSize = bytes.length;
    compressState.formatName = detectFormat(bytes).name;
    compressState.sampleName = sampleName;
    compressState.results = { lossy: null, lossless: null };
    showImage(byId("compress-preview"), image);
    setText("compress-facts", "原圖預覽：" + name + "，" + describeSize(image) + "，" +
      describeColor(image) + "，" + formatSize(bytes.length));
    setVisible("compress-empty", false);
    setVisible("compress-preview", true);
    setVisible("gray-note", image.isGray);
    byId("compress-start").disabled = false;
    markSample("compress-samples", sampleName);
    showCompressPage(currentMethod());
  }).catch(function (error) {
    showMessage("打不開這張圖片", error.message);
  });
}

/**
 * 依照目前的方法，顯示對應的設定與結果。切換失真與無失真時也會執行。
 * @param {string} method - "lossy" 或 "lossless"
 */
function showCompressPage(method) {
  setVisible("lossy-settings", method === "lossy");
  setVisible("lossless-settings", method === "lossless");
  const result = compressState.results[method];
  setVisible("compress-output", result !== null);
  if (result !== null) {
    showCompressResult(result, method);
  }
}

/* ---------- 壓縮 ---------- */

/**
 * 按下「開始壓縮」後執行。先讓按鈕顯示「壓縮中」，再開始計算。
 */
function startCompression() {
  const method = currentMethod();
  const button = byId("compress-start");
  button.disabled = true;
  button.textContent = "壓縮中…";
  setTimeout(function () {
    try {
      const quality = Number(byId("quality").value);
      const isHalfColor = byId("color-size").value === "half";
      const result = runCompression(compressState.image, method, quality, isHalfColor);
      result.fileName = packedName(compressState.fileName, method);
      compressState.results[method] = result;
      showCompressPage(currentMethod());
      byId("compress-output").scrollIntoView({ block: "start" });
    } catch (error) {
      showMessage("壓縮失敗", error.message);
    }
    button.disabled = false;
    button.textContent = "開始壓縮";
  }, 50);
}

/**
 * 壓縮一張圖片，馬上解壓縮，並計算失真。「解壓縮」與「測試結果」畫面也使用這個函式。
 * @param {Object} image - 圖片
 * @param {string} method - "lossy" 使用 JPEG，"lossless" 使用 PNG
 * @param {number} quality - JPEG 的品質
 * @param {boolean} isHalfColor - JPEG 的顏色要不要縮小一半
 * @returns {Object} 壓縮檔、解壓縮後的圖片、失真與花費的時間
 */
function runCompression(image, method, quality, isHalfColor) {
  const startTime = performance.now();
  let source = image;
  let encoded;
  if (method === "lossy") {
    source = removeTransparency(image); // JPEG 不能存透明度
    encoded = encodeJpeg(source, quality, isHalfColor);
  } else {
    encoded = encodePng(image);
  }
  const seconds = (performance.now() - startTime) / 1000;

  const restored = unpack(encoded.bytes, method);
  return {
    bytes: encoded.bytes,
    report: encoded.report,
    source: source,
    restored: restored,
    distortion: measureDistortion(source, restored),
    seconds: seconds,
    quality: quality,
    isHalfColor: isHalfColor
  };
}

/**
 * 解開一個壓縮檔。
 * @param {Uint8Array} bytes - 壓縮檔的內容
 * @param {string} method - "lossy" 是 JPEG，"lossless" 是 PNG
 * @returns {Object} 解壓縮後的圖片
 */
function unpack(bytes, method) {
  if (method === "lossy") {
    return decodeJpeg(bytes);
  }
  return decodePng(bytes);
}

/**
 * 決定壓縮檔的檔名，例如 Goldhill.tiff 變成 Goldhill_lossy.jpg。
 * @param {string} name - 原檔名
 * @param {string} method - "lossy" 或 "lossless"
 * @returns {string} 壓縮檔的檔名
 */
function packedName(name, method) {
  if (method === "lossy") {
    return removeExtension(name) + "_lossy.jpg";
  }
  return removeExtension(name) + "_lossless.png";
}

/* ---------- 顯示結果 ---------- */

/**
 * 顯示數值、兩張圖的比較與步驟。
 * @param {Object} result - runCompression 的結果
 * @param {string} method - 壓縮方法
 */
function showCompressResult(result, method) {
  const originalSize = compressState.fileSize;
  const compressedSize = result.bytes.length;
  const sizeChange = describeChange(originalSize, compressedSize);
  let formatName = "PNG";
  let formatNote = "無失真";
  if (method === "lossy") {
    formatName = "JPEG";
    formatNote = describeLossySettings(result);
  }

  showCards("compress", compressCards(result, method));
  showCompressNote(compressedSize);
  showBars("compress", "原始檔案", originalSize, "壓縮後", compressedSize);

  const image = compressState.image;
  showPicture("compress", "before", image, compressState.fileName,
    describeFile(image, originalSize, compressState.formatName, ["", describeColor(image), "", ""]));
  showPicture("compress", "after", result.restored, result.fileName,
    describeFile(image, compressedSize, formatName, [sizeChange, "尺寸不變", formatNote, sizeChange]));

  if (method === "lossy") {
    showSteps("compress", "圖片經過的四個步驟", lossySteps(result));
  } else {
    showSteps("compress", "圖片經過的三個步驟", losslessSteps(result));
  }
}

/**
 * 說明 JPEG 使用的設定。
 * @param {Object} result - runCompression 的結果
 * @returns {string} 例如 "品質 75，4:2:0"
 */
function describeLossySettings(result) {
  if (result.source.isGray) {
    return "品質 " + result.quality + "，灰階";
  }
  if (result.isHalfColor) {
    return "品質 " + result.quality + "，4:2:0";
  }
  return "品質 " + result.quality + "，4:4:4";
}

/**
 * 整理 7 張數值卡片。
 * @param {Object} result - runCompression 的結果
 * @param {string} method - 壓縮方法
 * @returns {Object[]} 給 showCards 使用的卡片
 */
function compressCards(result, method) {
  const numbers = measureCompression(compressState.fileSize, result.bytes.length);
  const before = formatSize(compressState.fileSize);
  const after = formatSize(result.bytes.length);
  let dataCard;
  if (method === "lossy") {
    dataCard = {
      title: "歸零的係數",
      value: result.report.zeroPercent.toFixed(1) + "%",
      note: "量化後變成 0、幾乎不用存的比例",
      compare: "",
      isLoss: false
    };
  } else {
    dataCard = {
      title: "重複的資料",
      value: result.report.copiedPercent.toFixed(1) + "%",
      note: "前面出現過、不用再存一次的比例",
      compare: "",
      isLoss: false
    };
  }

  const compare = "比較原圖與壓縮後";
  const cards = [
    { title: "壓縮比", value: formatRatio(numbers.ratio), note: before + " ÷ " + after, compare: compare, isLoss: false },
    { title: "壓縮率", value: numbers.savedPercent.toFixed(2) + "%", note: "(1 − " + after + " ÷ " + before + ") × 100",
      compare: compare, isLoss: false }
  ];
  return cards.concat(distortionCards(result.distortion, compare), [
    dataCard,
    { title: "壓縮時間", value: result.seconds.toFixed(2) + " 秒", note: "依電腦速度而定", compare: "", isLoss: false }
  ]);
}

/**
 * 整理失真率（MSE）、PSNR、SNR 這 3 張卡片。
 * @param {Object} distortion - measureDistortion 的結果
 * @param {string} compare - 比較的是哪兩個檔案
 * @returns {Object[]} 卡片
 */
function distortionCards(distortion, compare) {
  return [
    { title: "失真率（MSE 均方誤差）", value: distortion.mse.toFixed(2), note: "每個樣本誤差平方的平均，越低越好",
      compare: compare, isLoss: distortion.mse > 0 },
    { title: "PSNR", value: formatDecibel(distortion.psnr), note: "越高越接近原始畫面，35 dB 以上通常不易察覺",
      compare: compare, isLoss: false },
    { title: "SNR 訊噪比", value: formatDecibel(distortion.snr), note: "訊號比誤差大多少，越高越好",
      compare: compare, isLoss: false }
  ];
}

/**
 * 原檔案已經壓縮過時，補充和未壓縮的像素相比的壓縮比。
 * @param {number} compressedSize - 壓縮後的大小
 */
function showCompressNote(compressedSize) {
  const rawSize = countRawBytes(compressState.image);
  const isPacked = compressState.fileSize < rawSize;
  let text = "";
  if (compressedSize > compressState.fileSize) {
    text = "檔案變大了，因為原檔案是已經壓縮過的 " + compressState.formatName + "。";
  }
  if (isPacked) {
    text = text + "和未壓縮的像素（" + formatSize(rawSize) + "）相比，壓縮比是 " + formatRatio(rawSize / compressedSize) + "。";
  }
  setText("compress-note", text);
  setVisible("compress-note", text !== "");
}

/**
 * 整理 JPEG 的四個步驟。
 * @param {Object} result - runCompression 的結果
 * @returns {Object[]} 給 showSteps 使用的步驟
 */
function lossySteps(result) {
  const report = result.report;
  let colorText = "把 RGB 換成亮度 Y 與顏色 Cb、Cr。人眼對顏色較遲鈍，所以顏色可以縮小一半再存。";
  let colorFact = "要處理的數字剩下 " + (report.sampleCount / countRawBytes(result.source) * 100).toFixed(0) + "%";
  if (result.source.isGray) {
    colorText = "灰階圖的紅、綠、藍相同，本身就是亮度，不需要轉換。";
    colorFact = "只處理 1 個平面";
  }
  return [
    { title: "色彩轉換", text: colorText, fact: colorFact, isLoss: false },
    { title: "DCT 轉換", text: "切成 8×8 方塊，改寫成 64 種粗細紋理各要多少。",
      fact: report.blockCount.toLocaleString() + " 個方塊", isLoss: false },
    { title: "量化（失真主要在這裡）", text: "每個係數除以量化值再四捨五入，看不太出來的細紋理會變成 0。",
      fact: report.zeroPercent.toFixed(1) + "% 的係數變成 0", isLoss: true },
    { title: "熵編碼", text: "平均亮度只存和前一塊的差（DPCM），再用霍夫曼編碼寫成位元。這一步不失真。",
      fact: formatSize(result.bytes.length), isLoss: false }
  ];
}

/**
 * 整理 PNG 的三個步驟。
 * @param {Object} result - runCompression 的結果
 * @returns {Object[]} 給 showSteps 使用的步驟
 */
function losslessSteps(result) {
  const report = result.report;
  return [
    { title: "預測", text: "用左邊與上面的像素猜，只存實際值和猜測值的差。差值大多接近 0，比較容易壓縮。",
      fact: report.smallPercent.toFixed(1) + "% 的差值在 ±8 以內", isLoss: false },
    { title: "LZ77", text: "前面出現過的內容不用再存一次，改記「往回幾格、抄幾個」。",
      fact: "找到 " + report.matchCount.toLocaleString() + " 段重複的內容", isLoss: false },
    { title: "霍夫曼編碼", text: "常出現的數字用短代碼，少出現的用長代碼。三個步驟都能完全還原。",
      fact: formatSize(result.bytes.length), isLoss: false }
  ];
}

/**
 * @file decompress-page.js - 「解壓縮」畫面，失真與無失真共用
 *
 * 流程：選範例壓縮檔或上傳 -> 左邊顯示壓縮檔 -> 按下開始解壓縮 -> 下方顯示數值、圖片的比較與步驟。
 * 知道原圖時，會多顯示原圖與失真；使用者自己上傳的壓縮檔沒有原圖，只能比較解壓縮前後。
 * 解壓縮前的圖由瀏覽器直接打開壓縮檔，解壓縮後的圖由 jpeg.js 或 png.js 還原。
 * 失真只接受 JPEG，無失真只接受 PNG。
 * 範例是事先壓縮好的檔案，放在 samples/lossy 與 samples/lossless。
 */

/** 兩種方法各自選擇的壓縮檔，還沒選擇時是 null。 */
const decompressFiles = { lossy: null, lossless: null };

/* ---------- 設定與選擇壓縮檔 ---------- */

/**
 * 設定這個畫面的按鈕，網站啟動時執行一次。
 */
function setupDecompressPage() {
  setupPictures("decompress", ["original", "before", "after"]);
  setupFileButton("decompress-upload", "decompress-file", loadUploadedPack);
  byId("decompress-start").addEventListener("click", startDecompression);
  byId("download-bmp").addEventListener("click", function () {
    const file = decompressFiles[currentMethod()];
    saveFile(file.result.bmp, file.result.fileName);
  });
  setupSamples("lossy", "lossy-samples", function (bytes, sample) {
    loadSamplePack("lossy", bytes, sample);
  });
  setupSamples("lossless", "lossless-samples", function (bytes, sample) {
    loadSamplePack("lossless", bytes, sample);
  });
}

/**
 * 載入使用者上傳的壓縮檔。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {string} name - 檔名
 */
function loadUploadedPack(bytes, name) {
  loadPackedFile(currentMethod(), bytes, name, null, "");
}

/**
 * 載入一個事先壓縮好的範例。清單裡有寫原圖時，也一起讀取，才能和原圖比較。
 * @param {string} method - "lossy" 或 "lossless"
 * @param {Uint8Array} bytes - 壓縮檔的內容
 * @param {Object} sample - 範例 { name, originalName }
 */
function loadSamplePack(method, bytes, sample) {
  if (sample.originalName === "") {
    loadPackedFile(method, bytes, sample.name, null, sample.name);
    return;
  }
  loadSampleBytes("original", sample.originalName).then(function (originalBytes) {
    return readImage(originalBytes).then(function (image) {
      const original = {
        image: image,
        name: sample.originalName,
        size: originalBytes.length,
        formatName: detectFormat(originalBytes).name
      };
      if (method === "lossy") {
        original.image = removeTransparency(image); // JPEG 壓縮前會先去掉透明度
      }
      loadPackedFile(method, bytes, sample.name, original, sample.name);
    });
  }).catch(function () {
    loadPackedFile(method, bytes, sample.name, null, sample.name); // 找不到原圖時，仍然可以解壓縮
  });
}

/**
 * 載入一個壓縮檔，並清掉上一個檔案的結果。
 * @param {string} method - "lossy" 或 "lossless"
 * @param {Uint8Array} bytes - 檔案內容
 * @param {string} name - 檔名
 * @param {Object|null} original - 壓縮前的原圖 { image, name, size, formatName }；不知道原圖時是 null
 * @param {string} sampleName - 範例的檔名，不是範例時是空字串
 */
function loadPackedFile(method, bytes, name, original, sampleName) {
  if (!checkPackedFormat(method, bytes, name)) {
    return;
  }
  readWithBrowser(bytes).then(function (image) {
    let source = original;
    if (source !== null && (source.image.width !== image.width || source.image.height !== image.height)) {
      source = null; // 尺寸不同就不是同一張圖，不能比較
    }
    decompressFiles[method] = {
      bytes: bytes, name: name, image: image, original: source, sampleName: sampleName, result: null
    };
    showDecompressPage(currentMethod());
  }).catch(function (error) {
    showMessage("打不開這個壓縮檔", error.message);
  });
}

/**
 * 檢查壓縮檔的格式。格式不對時跳出提示，說明可以怎麼做。
 * @param {string} method - "lossy" 需要 JPEG，"lossless" 需要 PNG
 * @param {Uint8Array} bytes - 檔案內容
 * @param {string} name - 檔名
 * @returns {boolean} 格式正確時是 true
 */
function checkPackedFormat(method, bytes, name) {
  const formatName = detectFormat(bytes).name;
  if (method === "lossy" && formatName === "JPEG") {
    return true;
  }
  if (method === "lossless" && formatName === "PNG") {
    return true;
  }
  if (formatName === "PNG") {
    showMessage("這是 PNG 檔", "「" + name + "」請到「無失真壓縮」的「解壓縮」打開。");
  } else if (formatName === "JPEG") {
    showMessage("這是 JPEG 檔", "「" + name + "」請到「失真壓縮」的「解壓縮」打開。");
  } else {
    showMessage("不支援這個檔案", "「" + name + "」不能在這裡解壓縮。失真只能解開 .jpg，無失真只能解開 .png。");
  }
  return false;
}

/**
 * 依照目前的方法，顯示選擇的壓縮檔與結果。切換失真與無失真時也會執行。
 * @param {string} method - "lossy" 或 "lossless"
 */
function showDecompressPage(method) {
  if (method === "lossy") {
    setText("decompress-format", "支援 .jpg");
    setText("decompress-text", "使用 JPEG 解壓縮。壓縮時丟掉的細節不會回來。");
  } else {
    setText("decompress-format", "支援 .png");
    setText("decompress-text", "使用 PNG 解壓縮。每個像素都會和壓縮前相同。");
  }
  setVisible("lossy-samples", method === "lossy");
  setVisible("lossless-samples", method === "lossless");

  const file = decompressFiles[method];
  const hasFile = file !== null;
  setVisible("decompress-empty", !hasFile);
  setVisible("decompress-preview", hasFile);
  byId("decompress-start").disabled = !hasFile;
  setVisible("decompress-output", hasFile && file.result !== null);
  if (!hasFile) {
    setText("decompress-facts", "壓縮檔預覽");
    markSample(method + "-samples", "");
    return;
  }

  showImage(byId("decompress-preview"), file.image);
  setText("decompress-facts", "壓縮檔預覽：" + file.name + "，" + describeSize(file.image) + "，" +
    describeColor(file.image) + "，" + formatSize(file.bytes.length));
  markSample(method + "-samples", file.sampleName);
  if (file.result !== null) {
    showDecompressResult(file, method);
  }
}

/* ---------- 解壓縮 ---------- */

/**
 * 按下「開始解壓縮」後執行。先讓按鈕顯示「解壓縮中」，再開始計算。
 */
function startDecompression() {
  const method = currentMethod();
  const file = decompressFiles[method];
  const button = byId("decompress-start");
  button.disabled = true;
  button.textContent = "解壓縮中…";
  setTimeout(function () {
    try {
      const startTime = performance.now();
      const image = unpack(file.bytes, method);
      const seconds = (performance.now() - startTime) / 1000;
      file.result = {
        image: image,
        bmp: encodeBmp(image),
        fileName: removeExtension(file.name) + ".bmp",
        seconds: seconds
      };
      showDecompressPage(currentMethod());
      byId("decompress-output").scrollIntoView({ block: "start" });
    } catch (error) {
      showMessage("無法解壓縮", error.message);
    }
    button.disabled = false;
    button.textContent = "開始解壓縮";
  }, 50);
}

/* ---------- 顯示結果 ---------- */

/**
 * 顯示數值、圖片的比較與步驟。
 * @param {Object} file - 壓縮檔與解壓縮的結果
 * @param {string} method - "lossy" 或 "lossless"
 */
function showDecompressResult(file, method) {
  const result = file.result;
  const packedSize = file.bytes.length;
  const bmpSize = result.bmp.length;
  const sizeChange = "解壓縮前的 " + (bmpSize / packedSize).toFixed(2) + " 倍";
  let formatName = "PNG";
  let formatNote = "無失真";
  if (method === "lossy") {
    formatName = "JPEG";
    formatNote = "失真";
  }

  showCards("decompress", decompressCards(file));
  showBars("decompress", "解壓縮前", packedSize, "解壓縮後", bmpSize);

  showOriginal(file.original);
  showHints(file.original !== null, method);
  showPicture("decompress", "before", file.image, file.name,
    describeFile(file.image, packedSize, formatName, ["", describeColor(file.image), formatNote, ""]));
  showPicture("decompress", "after", result.image, result.fileName,
    describeFile(result.image, bmpSize, "BMP", [sizeChange, "和解壓縮前相同", "沒有壓縮", sizeChange]));

  if (method === "lossy") {
    showSteps("decompress", "把壓縮的四個步驟倒過來", lossyReverseSteps(file));
  } else {
    showSteps("decompress", "把壓縮的三個步驟倒過來", losslessReverseSteps(file));
  }
}

/**
 * 知道原圖時，在比較區的最左邊顯示原圖。
 * @param {Object|null} original - 原圖，格式見 loadPackedFile；不知道原圖時是 null
 */
function showOriginal(original) {
  setVisible("decompress-original", original !== null);
  if (original === null) {
    setText("decompress-pictures-title", "解壓縮前與解壓縮後的比較");
    setText("decompress-sync-text", "兩張圖一起放大與移動");
    return;
  }
  setText("decompress-pictures-title", "原圖、解壓縮前與解壓縮後的比較");
  setText("decompress-sync-text", "三張圖一起放大與移動");
  showPicture("decompress", "original", original.image, original.name,
    describeFile(original.image, original.size, original.formatName, ["", describeColor(original.image), "", ""]));
}

/**
 * 用藍色透明底的提示說明現在比較的是什麼。數值與圖片上方各有一則，有沒有原圖都會顯示。
 * @param {boolean} hasOriginal - 知不知道原圖
 * @param {string} method - "lossy" 或 "lossless"
 */
function showHints(hasOriginal, method) {
  if (!hasOriginal) {
    setText("decompress-cards-hint", "現在比較的是解壓縮前與解壓縮後的檔案大小。這個壓縮檔沒有原圖，所以不顯示失真率、PSNR 與 SNR。選範例壓縮檔，或從「壓縮」畫面按「拿去解壓縮」，就能和原圖比較。");
    setText("decompress-pictures-hint", "現在比較的是解壓縮前與解壓縮後。兩張圖看起來相同是正常的，因為解壓縮只是把壓縮檔攤開成每一個像素，不會改變畫面。");
    return;
  }
  setText("decompress-cards-hint", "現在比較的有兩組：失真率、PSNR 與 SNR 比較原圖與解壓縮後；「變成幾倍」比較解壓縮前與解壓縮後的檔案大小。");
  if (method === "lossy") {
    setText("decompress-pictures-hint", "現在比較的是原圖、解壓縮前與解壓縮後。想看失真，請比較原圖與解壓縮後；解壓縮前後看起來相同是正常的，因為解壓縮不會改變畫面。");
  } else {
    setText("decompress-pictures-hint", "現在比較的是原圖、解壓縮前與解壓縮後。三張圖的每個像素都相同，因為無失真壓縮不會丟掉任何資料。");
  }
}

/**
 * 整理數值卡片。知道原圖時有 7 張，不知道時只有 4 張。
 * @param {Object} file - 壓縮檔與解壓縮的結果
 * @returns {Object[]} 給 showCards 使用的卡片
 */
function decompressCards(file) {
  const packed = formatSize(file.bytes.length);
  const unpacked = formatSize(file.result.bmp.length);
  const times = file.result.bmp.length / file.bytes.length;
  let cards = [
    { title: "解壓縮後大小", value: unpacked, note: "每個像素都直接寫出來的 .bmp", compare: "", isLoss: false },
    { title: "變成幾倍", value: times.toFixed(2) + " 倍", note: unpacked + " ÷ " + packed,
      compare: "比較解壓縮前與解壓縮後", isLoss: false }
  ];
  if (file.original !== null) {
    const distortion = measureDistortion(file.original.image, file.result.image);
    cards = cards.concat(distortionCards(distortion, "比較原圖與解壓縮後"));
  }
  return cards.concat([
    { title: "壓縮檔大小", value: packed, note: "解壓縮前的檔案", compare: "", isLoss: false },
    { title: "解壓縮時間", value: file.result.seconds.toFixed(2) + " 秒", note: "依電腦速度而定", compare: "", isLoss: false }
  ]);
}

/**
 * 整理 JPEG 解壓縮的四個步驟。
 * @param {Object} file - 壓縮檔與解壓縮的結果
 * @returns {Object[]} 給 showSteps 使用的步驟
 */
function lossyReverseSteps(file) {
  let colorText = "把縮小的顏色補回原本的大小，再把 Y、Cb、Cr 換回 RGB。";
  if (file.result.image.isGray) {
    colorText = "灰階圖只有亮度，直接當成紅、綠、藍使用。";
  }
  return [
    { title: "熵解碼", text: "依照檔案裡的霍夫曼表，把位元變回整數。", fact: "讀取 " + formatSize(file.bytes.length), isLoss: false },
    { title: "反量化（失真救不回來）", text: "每個整數乘回量化值，得到大約的係數。壓縮時捨去的小數已經不見了。",
      fact: "這一步之後都是近似值", isLoss: true },
    { title: "反向 DCT", text: "把 64 種紋理的份量加起來，變回 8×8 個像素。", fact: "每次還原 64 個像素", isLoss: false },
    { title: "色彩還原", text: colorText, fact: describeSize(file.result.image), isLoss: false }
  ];
}

/**
 * 整理 PNG 解壓縮的三個步驟。
 * @param {Object} file - 壓縮檔與解壓縮的結果
 * @returns {Object[]} 給 showSteps 使用的步驟
 */
function losslessReverseSteps(file) {
  return [
    { title: "霍夫曼解碼", text: "依照檔案裡的霍夫曼表，把位元變回數字與抄寫的指示。", fact: "讀取 " + formatSize(file.bytes.length), isLoss: false },
    { title: "還原 LZ77", text: "看到「往回幾格、抄幾個」，就從前面已經解開的內容抄過來。", fact: "得到每個像素的差值", isLoss: false },
    { title: "倒回預測", text: "用同樣的方法猜，再加上差值，就是原本的像素。", fact: describeSize(file.result.image) + "，完全相同", isLoss: false }
  ];
}

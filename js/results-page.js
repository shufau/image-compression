/**
 * @file results-page.js - 「測試結果」畫面
 *
 * samples/original 資料夾裡的每張圖，失真與無失真各做一次：
 *   壓縮（算壓縮比） -> 解壓縮成 .bmp -> 和原圖比較（算失真率 MSE、PSNR）
 * 結果整理成表格，也可以下載成 .csv 檔，用 Excel 打開。
 */

/** 表格的內容，每一項是 .csv 的一列。 */
let testRows = [];

/**
 * 設定這個畫面的按鈕，網站啟動時執行一次。
 */
function setupResultsPage() {
  byId("test-quality").addEventListener("input", function () {
    setText("test-quality-value", byId("test-quality").value);
  });
  byId("test-start").addEventListener("click", startTest);
  byId("test-download").addEventListener("click", downloadTable);
}

/**
 * 按下「開始測試」後執行，依序處理每張範例圖片。
 */
function startTest() {
  testRows = [];
  byId("test-rows").replaceChildren();
  byId("test-start").disabled = true;
  byId("test-download").disabled = true;
  setText("test-status", "準備中…");

  loadSampleList("original").then(function (samples) {
    setVisible("test-output", true);
    return testNextImage(samples, 0);
  }).then(function () {
    setText("test-status", "完成，共 " + testRows.length + " 筆結果。");
    byId("test-download").disabled = false;
  }).catch(function (error) {
    setText("test-status", "");
    showMessage("無法完成測試", "讀不到範例圖片。請用網址打開網站，不要直接點兩下 index.html。\n" + error.message);
  }).then(function () {
    byId("test-start").disabled = false;
  });
}

/**
 * 測試第 index 張圖片，完成後再處理下一張。
 * @param {Object[]} samples - 所有範例
 * @param {number} index - 目前是第幾張
 * @returns {Promise} 全部完成時結束
 */
function testNextImage(samples, index) {
  if (index >= samples.length) {
    return Promise.resolve();
  }
  const name = samples[index].name;
  setText("test-status", "正在處理 " + name + "（" + (index + 1) + "／" + samples.length + "）");
  let fileSize = 0;
  return loadSampleBytes("original", name).then(function (bytes) {
    fileSize = bytes.length;
    return readImage(bytes);
  }).then(function (image) {
    addTestRow(name, fileSize, image, "lossy");
    addTestRow(name, fileSize, image, "lossless");
    return new Promise(function (resolve) {
      setTimeout(resolve, 20); // 讓網頁有空更新畫面
    });
  }).then(function () {
    return testNextImage(samples, index + 1);
  });
}

/**
 * 壓縮、解壓縮並比較一次，在表格加入一列。
 * @param {string} name - 檔名
 * @param {number} fileSize - 原檔案大小
 * @param {Object} image - 圖片
 * @param {string} method - "lossy" 或 "lossless"
 */
function addTestRow(name, fileSize, image, method) {
  const quality = Number(byId("test-quality").value);
  const result = runCompression(image, method, quality, true);
  const bmp = encodeBmp(result.restored);
  const fileName = packedName(name, method);
  const bmpName = removeExtension(fileName) + ".bmp";
  const rawSize = countRawBytes(image);
  const packedSize = result.bytes.length;
  let methodName = "無失真 PNG";
  let methodNote = "";
  if (method === "lossy") {
    methodName = "失真 JPEG";
    methodNote = "品質 " + quality;
  }

  const row = document.createElement("tr");
  if (method === "lossy") {
    // 同一張圖占兩列，原圖的資料只需要寫一次
    addImageCell(row, image, name, describeColor(image), 2);
    addNumberCell(row, fileSize.toLocaleString(), 2);
    addNumberCell(row, rawSize.toLocaleString(), 2);
  }
  const methodCell = createElement("td", "method", methodName);
  methodCell.append(createElement("small", "", methodNote));
  row.append(methodCell);
  addDownloadCell(row, result.bytes, fileName);
  addNumberCell(row, (fileSize / packedSize).toFixed(2), 1);
  addNumberCell(row, (rawSize / packedSize).toFixed(2), 1);
  addImageCell(row, result.restored, bmpName, "", 1);
  addDownloadCell(row, bmp, bmpName);
  addNumberCell(row, result.distortion.mse.toFixed(2), 1);
  addNumberCell(row, formatDecibel(result.distortion.psnr), 1);
  byId("test-rows").append(row);

  testRows.push([
    name, describeColor(image), fileSize, rawSize, methodName + " " + methodNote,
    fileName, packedSize, (fileSize / packedSize).toFixed(2), (rawSize / packedSize).toFixed(2),
    measureCompression(fileSize, packedSize).savedPercent.toFixed(2),
    bmpName, bmp.length, result.distortion.mse.toFixed(2),
    formatDecibel(result.distortion.psnr).replace(" dB", ""), formatDecibel(result.distortion.snr).replace(" dB", "")
  ]);
}

/**
 * 加入一格數字。
 * @param {HTMLElement} row - 表格的一列
 * @param {string} text - 數字
 * @param {number} rowCount - 這一格占幾列
 */
function addNumberCell(row, text, rowCount) {
  const cell = createElement("td", "number", text);
  cell.rowSpan = rowCount;
  row.append(cell);
}

/**
 * 加入一格縮圖與檔名。
 * @param {HTMLElement} row - 表格的一列
 * @param {Object} image - 圖片
 * @param {string} name - 檔名
 * @param {string} note - 檔名下方的說明，不需要時是空字串
 * @param {number} rowCount - 這一格占幾列
 */
function addImageCell(row, image, name, note, rowCount) {
  const cell = document.createElement("td");
  const canvas = document.createElement("canvas");
  showImage(canvas, image);
  cell.rowSpan = rowCount;
  cell.append(canvas, createElement("span", "file-name", name), createElement("small", "", note));
  row.append(cell);
}

/**
 * 加入一格檔案大小與下載按鈕。
 * @param {HTMLElement} row - 表格的一列
 * @param {Uint8Array} bytes - 檔案內容
 * @param {string} fileName - 檔名
 */
function addDownloadCell(row, bytes, fileName) {
  const cell = createElement("td", "number", bytes.length.toLocaleString());
  const button = createElement("button", "link", "下載");
  button.type = "button";
  button.setAttribute("aria-label", "下載 " + fileName);
  button.addEventListener("click", function () {
    saveFile(bytes, fileName);
  });
  cell.append(button);
  row.append(cell);
}

/**
 * 把表格存成 .csv 檔。
 */
function downloadTable() {
  const lines = ["原圖,色彩,原檔案 (byte),未壓縮像素 (byte),方法," +
    "壓縮檔,壓縮後 (byte),壓縮比（和原檔案比）,壓縮比（和像素比）,壓縮率 (%)," +
    "解壓縮後的檔案,解壓縮後 (byte),失真率（MSE 均方誤差）,PSNR (dB),SNR (dB)"];
  for (let i = 0; i < testRows.length; i = i + 1) {
    lines.push("\"" + testRows[i].join("\",\"") + "\"");
  }
  // 開頭的 \uFEFF 讓 Excel 知道這是 UTF-8，中文才不會變成亂碼
  saveFile(new TextEncoder().encode("\uFEFF" + lines.join("\r\n") + "\r\n"), "test-results.csv");
}

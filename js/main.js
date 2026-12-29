/**
 * @file main.js - 網站的起點，以及每個畫面共用的網頁工具
 *
 * 這個檔案最後載入。前面是共用工具：找元素、顯示文字、提示視窗、下載、拖曳、範例按鈕。
 * 最後面的「啟動」會設定每個畫面的按鈕，並顯示網址 # 後面指定的畫面。
 */

/** 網站的五個畫面，也是網址 # 後面的文字。前面是方法，後面是要做的事。 */
const PAGES = ["lossy-compress", "lossy-decompress", "lossless-compress", "lossless-decompress", "results"];

/** 可以使用的格式，顯示在提示視窗裡。 */
const SUPPORTED_TEXT = "可以使用的格式：JPG、PNG、WebP、AVIF、BMP、TIFF。";

/** 瀏覽器記住主題時使用的名稱。 */
const THEME_KEY = "image-compression-theme";

/* ---------- 網頁元素與文字 ---------- */

/**
 * 用 id 找到網頁元素。
 * @param {string} id - 元素的 id
 * @returns {HTMLElement} 元素
 */
function byId(id) {
  return document.getElementById(id);
}

/**
 * 改變元素的文字。
 * @param {string} id - 元素的 id
 * @param {string} text - 文字
 */
function setText(id, text) {
  byId(id).textContent = text;
}

/**
 * 建立一個網頁元素。
 * @param {string} tag - 標籤名稱，例如 "p"
 * @param {string} className - 樣式名稱，不需要時是空字串
 * @param {string} text - 文字
 * @returns {HTMLElement} 元素
 */
function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className !== "") {
    element.className = className;
  }
  element.textContent = text;
  return element;
}

/**
 * 顯示或隱藏元素。
 * @param {string} id - 元素的 id
 * @param {boolean} isVisible - true 顯示，false 隱藏
 */
function setVisible(id, isVisible) {
  byId(id).hidden = !isVisible;
}

/**
 * 把檔案大小變成容易閱讀的文字，1 KB 是 1024 byte。
 * @param {number} size - byte 數
 * @returns {string} 例如 "47.3 KB"
 */
function formatSize(size) {
  if (size < 1024) {
    return size + " B";
  }
  if (size < 1024 * 1024) {
    return (size / 1024).toFixed(1) + " KB";
  }
  return (size / 1024 / 1024).toFixed(2) + " MB";
}

/**
 * 把壓縮比變成文字。
 * @param {number} ratio - 壓縮比
 * @returns {string} 例如 "9.67 : 1"
 */
function formatRatio(ratio) {
  return ratio.toFixed(2) + " : 1";
}

/**
 * 把分貝（PSNR、SNR）變成文字。
 * @param {number} value - 分貝，完全相同時是 Infinity
 * @returns {string} 例如 "34.78 dB"
 */
function formatDecibel(value) {
  if (value === Infinity) {
    return "∞";
  }
  if (!Number.isFinite(value)) {
    return "無法計算"; // 原圖全黑時，沒有訊號可以當分子
  }
  return value.toFixed(2) + " dB";
}

/**
 * 說明檔案大小增加或減少多少。
 * @param {number} before - 原本的大小
 * @param {number} after - 後來的大小
 * @returns {string} 例如 "減少 89.7%"
 */
function describeChange(before, after) {
  const percent = (after / before - 1) * 100;
  if (percent > 0) {
    return "增加 " + percent.toFixed(1) + "%";
  }
  if (percent < 0) {
    return "減少 " + (-percent).toFixed(1) + "%";
  }
  return "大小不變";
}

/**
 * 說明圖片是彩色還是灰階。
 * @param {Object} image - 圖片
 * @returns {string} 文字
 */
function describeColor(image) {
  let text = "彩色";
  if (image.isGray) {
    text = "灰階";
  }
  if (image.hasAlpha) {
    text = text + "，有透明的部分";
  }
  return text;
}

/**
 * 說明圖片的寬與高。
 * @param {Object} image - 圖片
 * @returns {string} 例如 "512 × 512 像素"
 */
function describeSize(image) {
  return image.width + " × " + image.height + " 像素";
}

/**
 * 去掉副檔名。
 * @param {string} name - 檔名
 * @returns {string} 沒有副檔名的檔名
 */
function removeExtension(name) {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) {
    return name;
  }
  return name.slice(0, dot);
}

/**
 * 把圖片畫到畫布上。
 * @param {HTMLCanvasElement} canvas - 畫布
 * @param {Object} image - 圖片
 */
function showImage(canvas, image) {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext("2d").putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
}

/* ---------- 提示視窗與下載 ---------- */

/**
 * 跳出提示視窗。
 * @param {string} title - 標題
 * @param {string} text - 說明
 */
function showMessage(title, text) {
  setText("message-title", title);
  setText("message-text", text);
  if (!byId("message").open) {
    byId("message").showModal();
  }
}

/**
 * 檢查上傳的檔案是不是支援的圖片。不支援時跳出提示。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {string} name - 檔名
 * @returns {boolean} 支援時是 true
 */
function checkFormat(bytes, name) {
  const format = detectFormat(bytes);
  if (format.isSupported) {
    return true;
  }
  if (format.name === "") {
    showMessage("無法辨識這個檔案", "「" + name + "」不是支援的圖片。\n" + SUPPORTED_TEXT);
  } else {
    showMessage("不支援 " + format.name + " 檔", "「" + name + "」是 " + format.name + " 格式，請先轉成其他格式。\n" + SUPPORTED_TEXT);
  }
  return false;
}

/**
 * 下載檔案。
 * 放在 claude.ai 上時，瀏覽器會擋住一般的下載，要改用平台提供的功能。
 * @param {Uint8Array} bytes - 檔案內容
 * @param {string} name - 檔名
 */
function saveFile(bytes, name) {
  const blob = new Blob([bytes]);
  if (window.claude !== undefined && window.claude.use !== undefined) {
    saveOnClaude(blob, name);
    return;
  }
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(function () {
    URL.revokeObjectURL(url); // 下載開始後，釋放占用的記憶體
  }, 10000);
}

/**
 * 使用 claude.ai 提供的下載功能。
 * @param {Blob} blob - 檔案內容
 * @param {string} name - 檔名
 */
function saveOnClaude(blob, name) {
  window.claude.use("downloads").then(function (downloads) {
    if (downloads === null) {
      showMessage("這裡不能下載", "請改用放在 GitHub Pages 的網站下載。");
      return;
    }
    downloads.save({ filename: name, data: blob }).catch(function (error) {
      if (error.code === "rejected_extension") {
        showMessage("這裡不能下載 .bmp", "線上預覽不允許下載這種檔案，請改用放在 GitHub Pages 的網站。");
      } else if (error.code !== "declined") {
        showMessage("無法下載", error.message);
      }
    });
  });
}

/* ---------- 選擇與拖曳檔案 ---------- */

/**
 * 讀取使用者選的檔案。
 * @param {File} file - 檔案
 * @param {function} onLoad - 讀完後呼叫 onLoad(bytes, 檔名)
 */
function openFile(file, onLoad) {
  file.arrayBuffer().then(function (buffer) {
    onLoad(new Uint8Array(buffer), file.name);
  }, function () {
    showMessage("讀不到檔案", "請確認「" + file.name + "」還在原本的位置，再試一次。");
  });
}

/**
 * 設定選擇檔案的按鈕。
 * @param {string} buttonId - 按鈕的 id
 * @param {string} inputId - 檔案欄位的 id
 * @param {function} onLoad - 讀完後呼叫 onLoad(bytes, 檔名)
 */
function setupFileButton(buttonId, inputId, onLoad) {
  byId(buttonId).addEventListener("click", function () {
    byId(inputId).click();
  });
  byId(inputId).addEventListener("change", function () {
    if (byId(inputId).files.length > 0) {
      openFile(byId(inputId).files[0], onLoad);
      byId(inputId).value = ""; // 清空後，才能再次選擇同一個檔案
    }
  });
}

/**
 * 設定拖曳檔案。放開時，交給目前顯示的畫面處理。
 */
function setupDrop() {
  window.addEventListener("dragover", function (event) {
    event.preventDefault(); // 不讓瀏覽器直接打開檔案
    markDropping(true);
  });
  window.addEventListener("dragleave", function (event) {
    if (event.relatedTarget === null) {
      markDropping(false);
    }
  });
  window.addEventListener("drop", function (event) {
    event.preventDefault();
    markDropping(false);
    if (event.dataTransfer.files.length === 0) {
      return;
    }
    const file = event.dataTransfer.files[0];
    if (currentPage() === currentMethod() + "-compress") {
      openFile(file, loadUploadedPicture);
    } else if (currentPage() === currentMethod() + "-decompress") {
      openFile(file, loadUploadedPack);
    }
  });
}

/**
 * 拖曳檔案經過時，標示上傳的區域。
 * @param {boolean} isDropping - 是不是正在拖曳
 */
function markDropping(isDropping) {
  byId("compress-upload").classList.toggle("dropping", isDropping);
  byId("decompress-upload").classList.toggle("dropping", isDropping);
}

/* ---------- 範例按鈕 ---------- */

/**
 * 讀取一個範例資料夾，為每個檔案建立一個按鈕，並自動選好第一個。
 * @param {string} folder - samples 裡的資料夾名稱
 * @param {string} listId - 放按鈕的清單 id
 * @param {function} onPick - 選取後執行的函式 onPick(檔案內容, 範例)
 */
function setupSamples(folder, listId, onPick) {
  loadSampleList(folder).then(function (samples) {
    for (let i = 0; i < samples.length; i = i + 1) {
      addSample(folder, listId, samples[i], i === 0, onPick);
    }
  }).catch(function () {
    const item = createElement("li", "note", "這裡讀不到範例。直接點兩下 index.html 打開時，瀏覽器不允許讀取，請改用網址打開；你仍然可以上傳自己的檔案。");
    byId(listId).append(item);
  });
}

/**
 * 建立一個範例按鈕，包含縮圖與檔名。
 * @param {string} folder - samples 裡的資料夾名稱
 * @param {string} listId - 放按鈕的清單 id
 * @param {Object} sample - 範例 { name, originalName }
 * @param {boolean} isFirst - 是不是第一個，第一個會自動選取
 * @param {function} onPick - 選取後執行的函式 onPick(檔案內容, 範例)
 */
function addSample(folder, listId, sample, isFirst, onPick) {
  const item = document.createElement("li");
  const button = document.createElement("button");
  const thumbnail = document.createElement("canvas");
  // 底線後面加入看不見的換行點 \u200b，檔名太長時會在這裡換行
  const label = createElement("span", "", sample.name.replace("_", "_\u200b"));
  button.type = "button";
  button.dataset.name = sample.name; // 記住是哪一個，之後才能標示選取的按鈕
  button.setAttribute("aria-pressed", "false");
  button.append(thumbnail, label);
  item.append(button);
  byId(listId).append(item);

  loadSampleBytes(folder, sample.name).then(function (bytes) {
    button.addEventListener("click", function () {
      onPick(bytes, sample);
    });
    if (isFirst) {
      onPick(bytes, sample);
    }
    return readImage(bytes);
  }).then(function (image) {
    showImage(thumbnail, image);
  }).catch(function (error) {
    button.disabled = true;
    button.title = error.message;
  });
}

/**
 * 標示目前選的是哪一個範例。
 * @param {string} listId - 清單的 id
 * @param {string} name - 範例的檔名，沒有選範例時是空字串
 */
function markSample(listId, name) {
  const buttons = byId(listId).querySelectorAll("button");
  for (let i = 0; i < buttons.length; i = i + 1) {
    buttons[i].setAttribute("aria-pressed", String(buttons[i].dataset.name === name));
  }
}

/* ---------- 切換畫面與主題 ---------- */

/**
 * 從網址 # 後面的文字，找出目前的畫面。
 * @returns {string} 畫面名稱，沒有指定時是第一個
 */
function currentPage() {
  const name = location.hash.slice(1);
  if (PAGES.indexOf(name) >= 0) {
    return name;
  }
  return PAGES[0];
}

/**
 * 找出目前的方法。
 * @returns {string} "lossy" 失真，"lossless" 無失真
 */
function currentMethod() {
  if (currentPage().indexOf("lossless") === 0) {
    return "lossless";
  }
  return "lossy";
}

/**
 * 顯示目前的畫面，隱藏其他畫面。
 */
function showCurrentPage() {
  const page = currentPage();
  const method = currentMethod();
  const isResults = page === "results";
  const isCompress = page === method + "-compress";
  const isDecompress = page === method + "-decompress";
  setVisible("method-bar", !isResults);
  setVisible("page-compress", isCompress);
  setVisible("page-decompress", isDecompress);
  setVisible("page-results", isResults);
  markCurrent("nav-lossy", !isResults && method === "lossy");
  markCurrent("nav-lossless", !isResults && method === "lossless");
  markCurrent("nav-results", isResults);
  markCurrent("task-compress", isCompress);
  markCurrent("task-decompress", isDecompress);

  byId("task-compress").href = "#" + method + "-compress";
  byId("task-decompress").href = "#" + method + "-decompress";
  if (method === "lossy") {
    setText("method-title", "失真壓縮");
    setText("method-text", "使用 JPEG。丟掉眼睛不容易發現的細節，檔案會小很多。");
  } else {
    setText("method-title", "無失真壓縮");
    setText("method-text", "使用 PNG。每一個像素都完整保留，解壓縮後和原圖相同。");
  }
  if (isCompress) {
    showCompressPage(method);
  }
  if (isDecompress) {
    showDecompressPage(method);
  }
}

/**
 * 標示目前所在的連結。
 * @param {string} id - 連結的 id
 * @param {boolean} isCurrent - 是不是目前的畫面
 */
function markCurrent(id, isCurrent) {
  if (isCurrent) {
    byId(id).setAttribute("aria-current", "page");
  } else {
    byId(id).removeAttribute("aria-current");
  }
}

/**
 * 目前使用的主題。
 * @returns {string} "dark" 或 "light"
 */
function currentTheme() {
  if (document.documentElement.getAttribute("data-theme") === "light") {
    return "light";
  }
  return "dark";
}

/**
 * 更新主題按鈕的文字，寫的是「按下去會變成什麼」。
 */
function updateThemeButton() {
  if (currentTheme() === "dark") {
    setText("theme-button", "淺色");
  } else {
    setText("theme-button", "深色");
  }
}

/**
 * 套用上次選的主題，沒有選過時使用深色，並設定切換按鈕。
 */
function setupTheme() {
  let startTheme = "dark";
  try {
    if (localStorage.getItem(THEME_KEY) === "light") {
      startTheme = "light";
    }
  } catch (error) {
    // 瀏覽器不允許儲存時，每次都使用深色
  }
  document.documentElement.setAttribute("data-theme", startTheme);
  updateThemeButton();

  byId("theme-button").addEventListener("click", function () {
    let theme = "dark";
    if (currentTheme() === "dark") {
      theme = "light";
    }
    document.documentElement.setAttribute("data-theme", theme);
    updateThemeButton();
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (error) {
      // 存不了也不影響這一次的切換
    }
  });
}

/* ---------- 啟動 ---------- */

setupTheme();
setupDrop();
setupToggles();
setupCompressPage();
setupDecompressPage();
setupResultsPage();
byId("message-close").addEventListener("click", function () {
  byId("message").close();
});
window.addEventListener("hashchange", showCurrentPage);
showCurrentPage();

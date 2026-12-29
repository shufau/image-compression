/**
 * @file result-view.js - 結果區：數值卡片、圖片的比較與步驟說明
 *
 * 「壓縮」與「解壓縮」的結果排版相同，所以共用這個檔案。
 * 兩個畫面的元素 id 只差在開頭，例如 compress-cards 與 decompress-cards，
 * 函式的第一個參數 page 就是這個開頭："compress" 或 "decompress"。
 *
 * 放大的做法：外框（view）的大小固定，裡面的畫布（canvas）放大成好幾倍，
 * 再移動畫布的位置，讓想看的部分留在外框裡。
 * 放大的方式有三種：滾動滑鼠滾輪、點一下圖片、按下方的按鈕。
 */

/** 最多可以放大幾倍。1 倍是看到整張圖。 */
const MAX_ZOOM = 16;

/** 滾輪每滾動 1 個單位的倍數。滑鼠滾一格大約是 100 個單位，會放大約 1.22 倍。 */
const WHEEL_SPEED = 1.002;

/** 每張圖目前放大幾倍，以及畫面中心在圖片的哪裡（0 到 1，0.5 是正中間）。 */
const viewStates = {};

/* ---------- 數值卡片、長條與步驟 ---------- */

/**
 * 顯示一排數值卡片。
 * @param {string} page - 畫面名稱
 * @param {Object[]} cards - 每張卡片 { title, value, note, compare, isLoss }。
 *   compare 用藍色透明底的標籤寫出比較的是哪兩個檔案，沒有比較時是空字串；isLoss 是 true 時數值用紅色標示
 */
function showCards(page, cards) {
  const list = byId(page + "-cards");
  list.replaceChildren();
  for (let i = 0; i < cards.length; i = i + 1) {
    const card = document.createElement("div");
    card.classList.toggle("loss", cards[i].isLoss);
    card.append(
      createElement("dt", "", cards[i].title),
      createElement("dd", "value", cards[i].value),
      createElement("dd", "note", cards[i].note)
    );
    if (cards[i].compare !== "") {
      card.append(createElement("dd", "compare", cards[i].compare));
    }
    list.append(card);
  }
}

/**
 * 用長條比較前後兩個檔案的大小。
 * @param {string} page - 畫面名稱
 * @param {string} beforeName - 前面檔案的名稱
 * @param {number} beforeSize - 前面檔案的大小
 * @param {string} afterName - 後面檔案的名稱
 * @param {number} afterSize - 後面檔案的大小
 */
function showBars(page, beforeName, beforeSize, afterName, afterSize) {
  const list = byId(page + "-bars");
  const largest = Math.max(beforeSize, afterSize);
  list.replaceChildren();
  addBar(list, beforeName, beforeSize, largest, "before");
  addBar(list, afterName, afterSize, largest, "after");
}

/**
 * 加入一個長條。
 * @param {HTMLElement} list - 放長條的地方
 * @param {string} name - 名稱
 * @param {number} size - 大小
 * @param {number} largest - 最大的大小，長條的長度是 100%
 * @param {string} className - 樣式名稱
 */
function addBar(list, name, size, largest, className) {
  const row = document.createElement("div");
  const track = createElement("span", "track", "");
  const bar = createElement("i", className, "");
  bar.style.width = size / largest * 100 + "%";
  track.append(bar);
  row.append(createElement("span", "", name), track, createElement("b", "", formatSize(size)));
  list.append(row);
}

/**
 * 顯示步驟說明。
 * @param {string} page - 畫面名稱
 * @param {string} title - 標題
 * @param {Object[]} steps - 每一步 { title, text, fact, isLoss }，fact 是這張圖的實際數字
 */
function showSteps(page, title, steps) {
  const list = byId(page + "-steps");
  setText(page + "-steps-title", title);
  list.replaceChildren();
  for (let i = 0; i < steps.length; i = i + 1) {
    const item = document.createElement("li");
    item.classList.toggle("loss", steps[i].isLoss);
    item.append(
      createElement("h4", "", (i + 1) + ". " + steps[i].title),
      createElement("p", "", steps[i].text),
      createElement("p", "fact", steps[i].fact)
    );
    list.append(item);
  }
}

/* ---------- 圖片與檔案資訊 ---------- */

/**
 * 顯示其中一張圖片與它的檔案資訊。
 * @param {string} page - 畫面名稱
 * @param {string} side - 哪一張："original" 原圖，"before" 之前，"after" 之後
 * @param {Object} image - 圖片
 * @param {string} fileName - 檔名
 * @param {Object[]} details - 檔案資訊，每一項 { title, value, note }
 */
function showPicture(page, side, image, fileName, details) {
  const id = page + "-" + side;
  showImage(byId(id + "-canvas"), image);
  setText(id + "-name", fileName);

  // 外框和圖片的長寬比例相同，而且不超過原本的像素大小
  const view = byId(id + "-view");
  const ratio = image.width / image.height;
  view.style.aspectRatio = String(ratio);
  view.style.width = "min(100%, " + Math.max(image.width, 240) + "px, calc(64vh * " + ratio + "))";

  const list = byId(id + "-info");
  list.replaceChildren();
  for (let i = 0; i < details.length; i = i + 1) {
    const item = document.createElement("div");
    item.append(
      createElement("dt", "", details[i].title),
      createElement("dd", "value", details[i].value),
      createElement("dd", "note", details[i].note)
    );
    list.append(item);
  }
  moveView(id, 1, 0.5, 0.5);
}

/**
 * 整理一個檔案的資訊：檔案大小、尺寸、格式與每像素位元數。
 * @param {Object} image - 圖片
 * @param {number} size - 檔案大小
 * @param {string} formatName - 格式
 * @param {string[]} notes - 四個項目各自的附註
 * @returns {Object[]} 給 showPicture 使用的檔案資訊
 */
function describeFile(image, size, formatName, notes) {
  return [
    { title: "檔案大小", value: formatSize(size), note: notes[0] },
    { title: "尺寸", value: image.width + " × " + image.height, note: notes[1] },
    { title: "格式", value: formatName, note: notes[2] },
    { title: "每像素位元數", value: (size * 8 / (image.width * image.height)).toFixed(2), note: notes[3] }
  ];
}

/* ---------- 放大與移動 ---------- */

/**
 * 設定一個畫面的所有圖片，讓它們可以放大與移動。
 * @param {string} page - 畫面名稱
 * @param {string[]} sides - 這個畫面有哪幾張圖，例如 ["before", "after"]
 */
function setupPictures(page, sides) {
  for (let i = 0; i < sides.length; i = i + 1) {
    setupView(page, sides[i], sides);
  }
}

/**
 * 設定一張圖的放大按鈕、滾輪、點擊、拖曳與方向鍵。
 * @param {string} page - 畫面名稱
 * @param {string} side - 這一張
 * @param {string[]} sides - 這個畫面的所有圖片
 */
function setupView(page, side, sides) {
  const id = page + "-" + side;
  const view = byId(id + "-view");
  viewStates[id] = { zoom: 1, x: 0.5, y: 0.5 };

  // 勾選「一起放大與移動」時，其他圖也移動到同樣的地方
  function move(zoom, x, y) {
    moveView(id, zoom, x, y);
    if (byId(page + "-sync").checked) {
      for (let i = 0; i < sides.length; i = i + 1) {
        moveView(page + "-" + sides[i], zoom, x, y);
      }
    }
  }

  addZoomButton(id, "－", "縮小", function () {
    move(limitZoom(viewStates[id].zoom / 2), viewStates[id].x, viewStates[id].y);
  });
  byId(id + "-zoom").append(createElement("output", "", "1 倍"));
  addZoomButton(id, "＋", "放大", function () {
    move(limitZoom(viewStates[id].zoom * 2), viewStates[id].x, viewStates[id].y);
  });
  addZoomButton(id, "看整張", "回到看整張圖", function () {
    move(1, 0.5, 0.5);
  });

  setupWheel(id, view, move);
  setupDrag(id, view, move);
  view.addEventListener("keydown", function (event) {
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const arrow = arrows[event.key];
    const state = viewStates[id];
    if (arrow !== undefined && state.zoom > 1) {
      event.preventDefault(); // 不要捲動網頁
      move(state.zoom, state.x + arrow[0] * 0.1 / state.zoom, state.y + arrow[1] * 0.1 / state.zoom);
    }
  });
}

/**
 * 設定滑鼠滾輪：往上滾放大，往下滾縮小。滑鼠指著的那一點會留在原地。
 * 滑鼠在圖片上時，滾輪只控制圖片，不會捲動網頁。
 * @param {string} id - 這張圖的 id 開頭
 * @param {HTMLElement} view - 外框
 * @param {function} move - 移動圖片的函式 move(倍數, x, y)
 */
function setupWheel(id, view, move) {
  view.addEventListener("wheel", function (event) {
    event.preventDefault(); // 不要捲動網頁，已經放到最大或縮到最小時也一樣
    const state = viewStates[id];
    const zoom = limitZoom(state.zoom * Math.pow(WHEEL_SPEED, -event.deltaY));
    const area = view.getBoundingClientRect();
    const offsetX = (event.clientX - area.left) / area.width - 0.5; // 滑鼠離外框中心多遠
    const offsetY = (event.clientY - area.top) / area.height - 0.5;
    const pointX = state.x + offsetX / state.zoom; // 滑鼠指著圖片的哪裡
    const pointY = state.y + offsetY / state.zoom;
    move(zoom, pointX - offsetX / zoom, pointY - offsetY / zoom);
  });
}

/**
 * 設定滑鼠與手指：按住拖曳是移動，點一下是放大那個位置。
 * @param {string} id - 這張圖的 id 開頭
 * @param {HTMLElement} view - 外框
 * @param {function} move - 移動圖片的函式 move(倍數, x, y)
 */
function setupDrag(id, view, move) {
  let start = null; // 按下的位置，沒有按下時是 null
  let isDragged = false;

  view.addEventListener("pointerdown", function (event) {
    const state = viewStates[id];
    start = { mouseX: event.clientX, mouseY: event.clientY, x: state.x, y: state.y };
    isDragged = false;
    view.setPointerCapture(event.pointerId); // 滑鼠移到外框外面，也繼續收到事件
  });
  view.addEventListener("pointermove", function (event) {
    if (start === null) {
      return;
    }
    const moveX = event.clientX - start.mouseX;
    const moveY = event.clientY - start.mouseY;
    if (Math.abs(moveX) + Math.abs(moveY) > 4) {
      isDragged = true; // 移動超過 4 像素才算拖曳，避免手抖
    }
    if (isDragged) {
      const zoom = viewStates[id].zoom;
      move(zoom, start.x - moveX / view.clientWidth / zoom, start.y - moveY / view.clientHeight / zoom);
    }
  });
  view.addEventListener("pointerup", function (event) {
    if (start !== null && !isDragged) {
      // 算出點的是圖片的哪個位置，再放大 2 倍
      const state = viewStates[id];
      const area = view.getBoundingClientRect();
      const x = state.x + ((event.clientX - area.left) / area.width - 0.5) / state.zoom;
      const y = state.y + ((event.clientY - area.top) / area.height - 0.5) / state.zoom;
      move(limitZoom(state.zoom * 2), x, y);
    }
    start = null;
  });
  view.addEventListener("pointercancel", function () {
    start = null;
  });
}

/**
 * 加入一個放大用的按鈕。
 * @param {string} id - 這張圖的 id 開頭
 * @param {string} text - 按鈕文字
 * @param {string} label - 給螢幕閱讀器使用的說明
 * @param {function} onClick - 按下後執行的函式
 */
function addZoomButton(id, text, label, onClick) {
  const button = createElement("button", "", text);
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.addEventListener("click", onClick);
  byId(id + "-zoom").append(button);
}

/**
 * 把倍數限制在 1 到 MAX_ZOOM 之間。
 * @param {number} zoom - 倍數
 * @returns {number} 限制後的倍數
 */
function limitZoom(zoom) {
  return Math.max(1, Math.min(MAX_ZOOM, zoom));
}

/**
 * 放大一張圖，並移動到指定的位置。
 * @param {string} id - 這張圖的 id 開頭
 * @param {number} zoom - 倍數
 * @param {number} x - 畫面中心在圖片的橫向位置，0 到 1
 * @param {number} y - 畫面中心在圖片的直向位置，0 到 1
 */
function moveView(id, zoom, x, y) {
  const margin = 0.5 / zoom; // 中心離邊緣至少這麼遠，才不會看到圖片外面
  const state = viewStates[id];
  state.zoom = zoom;
  state.x = Math.max(margin, Math.min(1 - margin, x));
  state.y = Math.max(margin, Math.min(1 - margin, y));

  const canvas = byId(id + "-canvas");
  canvas.style.width = zoom * 100 + "%";
  canvas.style.left = (0.5 - state.x * zoom) * 100 + "%";
  canvas.style.top = (0.5 - state.y * zoom) * 100 + "%";
  byId(id + "-view").classList.toggle("zoomed", zoom > 1);
  byId(id + "-view").classList.toggle("pixels", zoom >= 2); // 放大 2 倍以上，顯示清楚的像素方格
  byId(id + "-zoom").querySelector("output").textContent = Number(zoom.toFixed(1)) + " 倍";
}

/* ---------- 收合 ---------- */

/**
 * 設定所有「收合」按鈕。按鈕的 aria-controls 寫著它控制哪一個區塊。
 */
function setupToggles() {
  const buttons = document.querySelectorAll(".toggle");
  for (let i = 0; i < buttons.length; i = i + 1) {
    const button = buttons[i];
    button.addEventListener("click", function () {
      const body = byId(button.getAttribute("aria-controls"));
      body.hidden = !body.hidden;
      button.setAttribute("aria-expanded", String(!body.hidden));
      if (body.hidden) {
        button.textContent = "展開";
      } else {
        button.textContent = "收合";
      }
    });
  }
}

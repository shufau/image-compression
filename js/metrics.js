/**
 * @file metrics.js - 計算壓縮效果與失真
 *
 * 公式（誤差是原值減還原值，每個像素的紅、綠、藍各算一個值）：
 *   壓縮比   = 原檔案大小 ÷ 壓縮後大小
 *   壓縮率   = (1 - 壓縮後大小 ÷ 原檔案大小) × 100
 *   失真率   = MSE（均方誤差）= 誤差平方的平均
 *   PSNR     = 10 × log10(255 × 255 ÷ MSE)
 *   SNR      = 10 × log10(原值平方的平均 ÷ MSE)
 */

/**
 * 計算壓縮比與壓縮率。壓縮率是負數時，代表檔案反而變大。
 * @param {number} originalSize - 原本的大小（byte）
 * @param {number} compressedSize - 壓縮後的大小（byte）
 * @returns {Object} { ratio: 壓縮比, savedPercent: 壓縮率 }
 */
function measureCompression(originalSize, compressedSize) {
  return {
    ratio: originalSize / compressedSize,
    savedPercent: (1 - compressedSize / originalSize) * 100
  };
}

/**
 * 比較兩張同樣大小的圖片，計算失真。
 * @param {Object} original - 原本的圖片
 * @param {Object} restored - 解壓縮後的圖片
 * @returns {Object} { mse: 失真率, psnr, snr }
 */
function measureDistortion(original, restored) {
  let errorSum = 0;  // 誤差平方的總和
  let signalSum = 0; // 原值平方的總和
  for (let i = 0; i < original.data.length; i = i + 4) {
    for (let c = 0; c < 3; c = c + 1) {
      const value = original.data[i + c];
      const error = value - restored.data[i + c];
      errorSum = errorSum + error * error;
      signalSum = signalSum + value * value;
    }
  }

  const valueCount = original.width * original.height * 3;
  const mse = errorSum / valueCount;
  const signalPower = signalSum / valueCount;
  if (mse === 0) {
    // 完全相同時沒有誤差，PSNR 與 SNR 是無限大
    return { mse: 0, psnr: Infinity, snr: Infinity };
  }
  return {
    mse: mse,
    psnr: 10 * Math.log10(255 * 255 / mse),
    snr: 10 * Math.log10(signalPower / mse)
  };
}

/** 放大镜和存图片要读画面，WebGL 默认画完就清空，这里让它留着 */
const get = HTMLCanvasElement.prototype.getContext as any
;(HTMLCanvasElement.prototype as any).getContext = function (t: string, o?: any) { return get.call(this, t, /^webgl/.test(t) ? { ...o, preserveDrawingBuffer: true } : o) }

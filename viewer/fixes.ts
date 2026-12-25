import { Material, ShaderChunk } from 'three'

/**
 * 上游问题：块或标注里 0 层的细线继承了带线宽的图层后，会被换成粗线材质，
 * 但几何体还是普通线段，结果整条线画不出来。已经是细线的就保持细线。
 */
export function fixInheritedLineMaterials(view: any) {
  const mgr = view._inheritedLayerMaterialMapper?.renderer?.styleManager?.lineMgr
  if (!mgr?.applyInheritedLayerTraits) throw new Error('引擎版本变了：找不到线材质管理')
  const apply = mgr.applyInheritedLayerTraits.bind(mgr)
  mgr.applyInheritedLayerTraits = (traits: any, layer: any, bindings: any, material: any) => {
    apply(traits, layer, bindings, material)
    // 0 = 细线。不能留「随层」，否则建材质时又会去查图层线宽
    if (layer && material && !material.isLineMaterial) traits.lineWeight = 0
  }
}

/**
 * 黑底上看不清的深色（藏青、深灰字）只在显示时提亮，色相不变；亮色和图片不动，图纸数据不改。
 * 所有材质输出前都会经过 colorspace_fragment，在这里统一处理。
 */
const plain = ShaderChunk.colorspace_fragment
const lifted = plain + `
#if !defined( USE_MAP )
  { float kv = max( gl_FragColor.r, max( gl_FragColor.g, gl_FragColor.b ) );
    if ( kv > 0.02 && kv < 0.8 ) gl_FragColor.rgb *= ( 0.6 + 0.25 * kv ) / kv;
    float kl = dot( gl_FragColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
    if ( kv > 0.02 && kl < 0.24 ) gl_FragColor.rgb += ( 1.0 - gl_FragColor.rgb ) * ( 0.24 - kl ) / ( 1.0 - kl ); }
#endif
`
let onBlack = false
const key = Material.prototype.customProgramCacheKey
Material.prototype.customProgramCacheKey = function () { return key.call(this) + (onBlack ? '|black' : '') }
export function liftDarkColors(black: boolean, view: any) {
  if (black === onBlack) return
  onBlack = black
  ;(ShaderChunk as any).colorspace_fragment = black ? lifted : plain
  view.internalScene.traverse((o: any) => { for (const m of [o.material].flat()) if (m) m.needsUpdate = true })
}

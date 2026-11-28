import { GreaterEqualCompare, type DepthTexture, type DirectionalLight, type LightShadow, type SpotLight } from 'three'
import type { Node } from 'three/webgpu'
import { float, lightShadowMatrix, positionWorld, texture, varying, vec2, vec3, vec4 } from 'three/tsl'

/** Fixed samples in shadow-map space: camera motion cannot rotate the filter noise. */
export function sombraEstable(light: DirectionalLight | SpotLight) {
  const radius = light.shadow.radius, mapSize = light.shadow.mapSize.x
  // normalBias on the beauty pass can include bumps from cloth and wood.
  // Interpolate the actual triangle for the slope, preserving those material normals.
  const clip = varying(lightShadowMatrix(light).mul(vec4(positionWorld, 1)))
  const projected = clip.xyz.div(clip.w).mul(vec3(1, -1, 1))
  return ({depthTexture,shadowCoord,depthLayer}: {depthTexture:DepthTexture;shadowCoord:Node<'vec3'>;shadow:LightShadow;depthLayer:Node<'int'>}) => {
    // Same projected receiver plane as WebGL, expressed in this backend's
    // shadow coordinates (including its Y direction and depth convention).
    const n = projected.dFdx().cross(projected.dFdy())
    const slope = n.xy.negate().mul(n.z.sign().div(n.z.abs().max(1e-16))).clamp(-4, 4).div(mapSize)
    // Each hardware comparison filters four texels with one reference depth.
    // Allow their remaining sub-texel slope without widening the disk filter.
    const footprint = slope.x.abs().add(slope.y.abs())
    const reference = depthTexture.compareFunction === GreaterEqualCompare
      ? shadowCoord.z.add(footprint) : shadowCoord.z.sub(footprint)
    let total:Node<'float'>=float(0)
    const count=24
    for(let i=0;i<count;i++) {
      const r=Math.sqrt((i+.5)/count)*radius,angle=i*2.399963229728653
      const offset=vec2(Math.cos(angle)*r,Math.sin(angle)*r)
      let depth=texture(depthTexture,shadowCoord.xy.add(offset.div(mapSize)))
      if('isArrayTexture' in depthTexture && depthTexture.isArrayTexture)depth=depth.depth(depthLayer)
      // Comparison samplers return a scalar; r187's declaration retains vec4.
      total=total.add(depth.compare(reference.add(slope.dot(offset))) as unknown as Node<'float'>)
    }
    return total.div(count)
  }
}

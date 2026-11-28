import { ShaderChunk } from 'three'

// r180 stores packed depths and samples the nearest texel at each PCF tap.
// Evaluate the receiver at that texel's centre, including the fractional
// offset of the central tap. Keep Three's kernel, weights and depth decoding.
const comparar = `
float compararPlanoPCF(sampler2D mapa, vec2 tam, vec2 origen, vec2 pendiente, vec2 uv, float profundidad) {
  vec2 centro = clamp(floor(uv * tam), vec2(0.), tam - 1.) + .5;
  return texture2DCompare(mapa, uv, profundidad + dot(centro - origen, pendiente));
}
`

const plano = `
#if defined( SHADOWMAP_TYPE_PCF )
  vec3 n = cross(dFdx(shadowCoord.xyz), dFdy(shadowCoord.xyz));
  // dz/du and dz/dv of the projected triangle. Bound extrapolation at grazing angles.
  vec2 pendiente = clamp(-n.xy * (sign(n.z) / max(abs(n.z), 1e-16)), -4., 4.) / shadowMapSize;
  vec2 origen = shadowCoord.xy * shadowMapSize;
#endif
`

export function instalarSombrasWebGL() {
  const fuente = ShaderChunk.shadowmap_pars_fragment
  if (fuente.includes('compararPlanoPCF')) return
  const inicio = fuente.indexOf('#if defined( SHADOWMAP_TYPE_PCF )')
  const fin = fuente.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )', inicio)
  ShaderChunk.shadowmap_pars_fragment = fuente.slice(0, inicio)
    .replace('float getShadow(', comparar + '\nfloat getShadow(')
    .replace('if ( frustumTest )', plano + '\nif ( frustumTest )')
    + fuente.slice(inicio, fin).replaceAll('texture2DCompare( shadowMap,',
      'compararPlanoPCF( shadowMap, shadowMapSize, origen, pendiente,')
    + fuente.slice(fin)
  // receiveShadow is uniform per draw. Evaluate derivatives uniformly across
  // the edge of a spotlight; getShadow still skips reads outside its frustum.
  ShaderChunk.lights_fragment_begin = ShaderChunk.lights_fragment_begin.replaceAll(
    '( directLight.visible && receiveShadow ) ? getShadow(', 'receiveShadow ? getShadow(')
}

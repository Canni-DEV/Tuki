import type { Part, Shape, Triple } from './shapes'

const box = (at: Triple, size: Triple): Shape => ({ kind: 'box', at, size })
const cylinder = (at: Triple, diameter: number, height: number): Shape => ({ kind: 'cylinder', at, size: [diameter,height,diameter] })
const hull = (p: Triple[]): Shape => ({ kind: 'hull', at:[0,0,0], size:[0,0,0], points:p.flat() })

export const diametroBaseLanzador = .066
// The wider front puts the lip far enough from the seat for a 30° shot.
export const cuencoLanzador = { centroZ:.005, radioAsiento:.0015, alturaBorde:.017, radioFrontal:.021, radioTrasero:.018 }

/** Authoring and collision volumes use the same metric descriptions. */
export function agregarDispositivos(catalog: Record<string, Shape[]>, assemblies: Record<string, Part[]>) {
  catalog.launcherBase = [cylinder([0,.003,0],diametroBaseLanzador,.006), cylinder([0,.008,0],.024,.004)]
  // All 24 sectors form a shallow dish. Only its rear half continues up to the funnel mouth.
  for (let i=0;i<24;i++) {
    const asiento: Triple[] = [], pared: Triple[] = []
    for (const t of [i*Math.PI/12,(i+1)*Math.PI/12]) {
      const punto = (r: number, y: number, z=0): Triple => [r*Math.cos(t),y,r*Math.sin(t)+z]
      const haciaFrente = (Math.sin(t)+1)/2
      const {radioTrasero,radioFrontal,alturaBorde,centroZ,radioAsiento} = cuencoLanzador
      const radio = radioTrasero+(radioFrontal-radioTrasero)*haciaFrente
      const cantoInterior = punto(radio,alturaBorde), cantoExterior = punto(radio+.0027,alturaBorde)
      asiento.push(punto(radioAsiento,.010,centroZ),punto(.014,.010),cantoInterior,cantoExterior)
      pared.push(cantoInterior,cantoExterior,punto(.029,.047),punto(.032,.047))
    }
    catalog.launcherBase.push(hull(asiento))
    if (i>=12) catalog.launcherBase.push(hull(pared))
  }
  catalog.launcherPin = [cylinder([0,0,0],.009,.003)]
  for (const angle of [30,45,60]) assemblies['launcher'+angle] = [
    { key:'base',asset:'launcherBase',at:[0,0,0] },
    { key:'pin',asset:'launcherPin',at:[0,.009,-.012],pitch:Math.PI/2-angle*Math.PI/180 },
  ]
  const floor: Triple[]=[]
  for (const x of [-.017,.017]) for (const [z,y] of [[-.033,.015],[.033,.004]])
    floor.push([x,y,z],[x,.002,z])
  catalog.holderBase = [box([0,.001,0],[.046,.002,.066]),hull(floor),
    ...[-.020,.020].map(x=>box([x,.014,0],[.003,.026,.066]))]
  catalog.holderStop = [box([0,.010,0],[.036,.020,.002])]
  assemblies.holder = [{key:'base',asset:'holderBase',at:[0,0,0]},
    {key:'stop',asset:'holderStop',at:[0,.007,.001],slide:'y',limits:[0,.030],mass:.002}]
  catalog.springBase = [box([0,.002,0],[.054,.004,.054]),cylinder([0,.008,0],.010,.012)]
  catalog.springHead = [box([0,0,0],[.040,.003,.040])]
  for(const angle of [0,15,30]) assemblies['springplate'+angle] = [
    {key:'base',asset:'springBase',at:[0,0,0]},
    {key:'head',asset:'springHead',at:[0,.014,0],slide:'y',pitch:angle*Math.PI/180,limits:[0,.012],mass:.001},
  ]
  catalog.liftBase = [box([0,.003,0],[.090,.006,.070]),
    ...[-.040,.040].map(x=>box([x,.088,-.028],[.005,.170,.005])),
    box([0,.174,-.028],[.085,.006,.008])]
  catalog.liftPlatform = [hull([[-.018,-.002,-.022],[.018,-.002,-.022],[-.018,.011,-.022],[.018,.011,-.022],[-.018,-.002,.022],[.018,-.002,.022],[-.018,.002,.022],[.018,.002,.022]]),
    ...[-.017,.017].map(x=>box([x,.006,0],[.002,.012,.044])),
    box([0,.006,-.021],[.032,.012,.002])]
  catalog.liftStop = [box([0,.011,0],[.032,.022,.002])]
  for(const weight of [6,12,24]) {
    const h=.008+weight/1000
    catalog['liftWeight'+weight]=[box([0,h/2,0],[.026,h,.032])]
    assemblies['lift'+weight]=[
      {key:'base',asset:'liftBase',at:[0,0,0]},
      {key:'platform',asset:'liftPlatform',at:[-.022,.012,0],slide:'y',limits:[0,.12],mass:.007},
      {key:'stop',asset:'liftStop',at:[-.022,.013,.021],mass:.001},
      {key:'weight',asset:'liftWeight'+weight,at:[.024,.132,0],slide:'y',limits:[-.12,0],mass:.008+weight/1000},
    ]
  }
}

// GPD WIN 4 (2025), closed slider. Dimensions in mm. GPL-3.0-or-later.
// Envelope from https://www.gpd.hk/gpdwin42025techspecs. Front panel landmarks
// estimated from a 766 px wide product view, centred at (400,355.5).
import {
  Scene, Group, SphereGeometry, WebGLRenderer, PerspectiveCamera, Mesh, MeshPhongMaterial,
  MeshBasicMaterial, CanvasTexture, SRGBColorSpace, CylinderGeometry, TorusGeometry,
  HemisphereLight, DirectionalLight, PlaneGeometry, ExtrudeGeometry, Shape,
  type BufferGeometry, type Material,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

// Drawn once for both live and stationary poses. All artwork is local.
function wallpaper(ctx: CanvasRenderingContext2D) {
  const bg = ctx.createRadialGradient(468,242,4,512,288,590)
  bg.addColorStop(0,'#1047a8')
  bg.addColorStop(.55,'#06133d')
  bg.addColorStop(1,'#02091c')
  ctx.fillStyle = bg
  ctx.fillRect(0,0,1024,576)
  ctx.lineWidth = 3
  for (const [a,b,c,d,e,f] of [
    [60,340,-15,-280,116,238], [485,20,-186,28,72,248],
    [315,-112,-350,125,153,255], [365,-165,-440,36,210,249],
    [190,430,107,51,99,236], [145,477,332,55,214,255],
    [254,533,362,76,121,255], [466,457,534,72,145,255],
  ]) {
    for(let i = 280; i >= 0; i--) {
      const t = i/280
      const k = Math.exp(-6*t), h = Math.exp(-40*t)
      ctx.strokeStyle = 'rgba('+[d*k+148*h,e*k+114*h,48+f*Math.sqrt(k)+66*h,(1-t)*.78].join(',')+')'
      ctx.beginPath()
      ctx.moveTo(-5,a+i*1.15)
      ctx.bezierCurveTo(310,b+i*1.65,570,c+i*.2,1030,b-180+i*.85)
      ctx.stroke()
    }
  }
  const shade = ctx.createRadialGradient(512,288,70,512,288,355)
  shade.addColorStop(0,'#011036bf')
  shade.addColorStop(1,'#04114b00')
  ctx.fillStyle = shade
  ctx.fillRect(0,0,1024,576)
  ctx.save()
  ctx.translate(512,288)
  ctx.scale(.31,.31)
  ctx.translate(-504,-526)
  // Shared silhouette of the Forge mark in public/logo.svg.
  const glyph = new Path2D('M180 800 350 220H852L714 385H460L436 465H707L575 620H390Z')
  const mark = ctx.createLinearGradient(400,220,526,742)
  mark.addColorStop(0,'#ffffff')
  mark.addColorStop(.48,'#a6eeff')
  mark.addColorStop(.52,'#5e93ff')
  mark.addColorStop(1,'#1750e5')
  ctx.shadowBlur = 32
  ctx.shadowColor = '#009aff'
  ctx.fillStyle = mark
  ctx.fill(glyph)
  ctx.lineWidth = 10
  ctx.strokeStyle = '#d5f8ff'
  ctx.stroke(glyph)
  ctx.restore()
  const sheen = ctx.createLinearGradient(0,0,218,500)
  sheen.addColorStop(0,'#ccedff35')
  sheen.addColorStop(.6,'#d7f1ff00')
  ctx.fillStyle = sheen
  ctx.fillRect(0,0,1024,576)
}

// The left and right arcs are continuous from the RGB shoulder to the lower key.
// Taper the rear and front shells independently so the metallic side strip
// stays visible along the entire curve when viewed from straight ahead.
function outline(inset:number) {
  const w = 110-inset, h = 46-inset, edge = 89-inset*.55
  const s = new Shape()
  s.moveTo(-edge,h)
  s.lineTo(edge,h)
  s.bezierCurveTo(edge+4,h,w,h*.55,w,0)
  s.bezierCurveTo(w,-h*.55,edge+5,-h,edge,-h)
  s.lineTo(-edge,-h)
  s.bezierCurveTo(-edge-5,-h,-w,-h*.55,-w,0)
  s.bezierCurveTo(-w,h*.55,-edge-4,h,-edge,h)
  return s
}

export function createConsole(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true })
  const overlay = canvas.parentElement?.querySelector<HTMLElement>('[data-console-plane]')
  const scene = new Scene()
  const camera = new PerspectiveCamera(11, 2, 1, 2000)
  const shell = new Group()
  scene.add(shell, new HemisphereLight(0xeeffff,0x65709a,1.13))
  for (const [color,intensity,x,y,z] of [
    [0xfffaff,2.35,-3,5,5],[0x8ccaff,3,3,1,1],[0x5aaaff,4,-5,1,-2],
    [0xa7d4ff,4,2,4,-3],[0x426dee,2.2,0,-4,-1],
  ]) {
    const light = new DirectionalLight(color,intensity)
    light.position.set(x,y,z)
    scene.add(light)
  }
  const textures: CanvasTexture[] = []
  function mesh(geometry:BufferGeometry, material:Material,x:number,y:number,z:number) {
    const part = new Mesh(geometry,material)
    part.position.set(x,y,z)
    shell.add(part)
    return part
  }
  function decal(w:number,h:number,x:number,y:number,z:number,label?:string) {
    const c = document.createElement('canvas')
    c.width = label ? 128 : 1024
    c.height = label ? 128 : 576
    const ctx = c.getContext('2d')!
    if (label) {
      ctx.fillStyle = '#eef5ff'
      ctx.font = label.length>1 ? 'bold 31px Arial' : 'bold 110px Arial'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label,64,67)
    } else wallpaper(ctx)
    const map = new CanvasTexture(c)
    map.colorSpace = SRGBColorSpace
    textures.push(map)
    mesh(new PlaneGeometry(w,h),new MeshBasicMaterial({map,transparent:!!label}),x,y,z)
  }
  const finish = (color:number, specular=0x38404c, shininess=32) =>
    new MeshPhongMaterial({ color,specular,shininess })
  const graphite = finish(0x212428,0x252734,37)
  const face = finish(0x40434a,0x292a30,40)
  const black = finish(0x101114,0x414451)
  const gloss = finish(0x101015,0x8c93aa,39)
  const recess = finish(0x020307,0x07090f)
  const rubber = finish(0x17181c,0x444650,17)
  const chrome = finish(0x565962,0x9eafc2)
  const titanium = finish(0x373b42,0x8c8f99)
  const led = new MeshBasicMaterial({color:0x98eaff})
  const white = new MeshBasicMaterial({color:0xe1efff})
  const box = (w:number,h:number,d:number,r:number,mat:Material,x:number,y:number,z:number) =>
    mesh(new RoundedBoxGeometry(w,h,d,2,r),mat,x,y,z)
  function disc(r:number,d:number,mat:Material,x:number,y:number,z:number) {
    mesh(new CylinderGeometry(r,r+.12,d,40),mat,x,y,z).rotation.x = Math.PI/2
  }
  function ring(r:number,d:number,mat:Material,x:number,y:number,z:number) {
    mesh(new TorusGeometry(r,d,8,56),mat,x,y,z)
  }
  // Project soft contact shadows onto the grips. The map remains attached
  // to the shell across rotations without a realtime shadow pass.
  function shadeFace(geometry:BufferGeometry) {
    const c = document.createElement('canvas')
    c.width=1760
    c.height=736
    const ctx=c.getContext('2d')!
    ctx.translate(c.width/2,c.height/2)
    ctx.scale(8,-8)
    ctx.fillStyle='#eee'
    ctx.fillRect(-110,-46,220,92)
    for (const sign of [-1,1]) {
      const rim=ctx.createRadialGradient(sign*25,0,55,sign*25,0,84)
      rim.addColorStop(0,'#1110')
      rim.addColorStop(.7,'#03040760')
      rim.addColorStop(1,'#000e')
      ctx.fillStyle=rim
      ctx.fillRect(sign*70,-46,sign*40,92)
      const seam=ctx.createLinearGradient(sign*74,0,sign*81,0)
      seam.addColorStop(0,'#0009')
      seam.addColorStop(1,'#1110')
      ctx.fillStyle=seam
      ctx.fillRect(sign*73,-46,sign*10,92)
    }
    for(const [x,y,r] of [[-88.8,22.1,10],[86.4,-6.1,10],[89,21.4,10],
      [-88.8,-3.92,12],[-87.45,-23.97,5.8],[86.4,-23.7,6]]) {
      const shadow=ctx.createRadialGradient(x,y,r*.9,x+.8,y-.65,r+3.3)
      shadow.addColorStop(0,'#0009')
      shadow.addColorStop(1,'#0000')
      ctx.fillStyle=shadow
      ctx.fillRect(x-r-5,y-r-5,2*r+10,2*r+10)
    }
    const map=new CanvasTexture(c)
    textures.push(map)
    map.colorSpace=SRGBColorSpace
    face.map=map
    const uv=geometry.getAttribute('uv')
    const pos=geometry.getAttribute('position')
    for(let i=0;i<pos.count;i++) uv.setXY(i,.5+pos.getX(i)/220,.5+pos.getY(i)*1.09/92)
  }
  function mold(s:Shape,depth:number,r:number,mat:Material,x:number,y:number,z:number) {
    const geometry = new ExtrudeGeometry(s,{
      depth,bevelThickness:r,bevelSize:r,bevelSegments:5,curveSegments:48,
    })
    if(mat===face) shadeFace(geometry)
    return mesh(geometry,mat,x,y,z)
  }

  // Overall width 220, height 92. Split back, silver spine and contoured face.
  mold(outline(5),9,4,black,0,0,-10)
  mold(outline(1),3.6,.9,recess,0,0,-2.3)
  mold(outline(2),6.7,2,chrome,0,0,.1)
  mold(outline(4.7),2.1,.8,recess,0,0,7.3).scale.y=1.09
  mold(outline(7.8),.9,3.5,face,0,0,7.3).scale.y=1.09
  box(149,91.28,5.5,1.4,black,0,0,11.2)
  box(148.8,90.9,1.6,.74,titanium,0,0,13.7)
  box(148.7,86.6,.65,.25,recess,0,0,14.4)
  decal(133,74.8125,0,.34,14.76)
  // Slider seams, return lip, bottom USB-C and volume rocker.
  for(const sign of [-1,1]) {
    box(147,.52,.5,.24,chrome,0,sign*44.85,14.45)
    box(.65,89,1,.3,black,sign*74.7,0,11.7)
  }
  box(11,2,4.5,1,recess,0,-45.8,-1)
  box(8.4,.4,.9,.2,titanium,0,-46.82,-1)
  for(const x of [-52,-44,-27]) box(6.7,1.6,3,.8,chrome,x,45.8,2.4)

  // Upper exhaust and plugs, visible only at stronger viewing angles.
  for(let i=0;i<21;i++) box(1.55,1.5,7,.7,recess,-12+i*2.5,45.57,.7)
  box(11,1.6,4.4,.78,recess,63,45.58,.7)
  box(14.8,1.6,4.4,.78,recess,47,45.58,.1)
  box(1.38,13,2.8,.67,recess,-109.5,0,3.2)
  box(1.65,8,2.7,.83,black,-108.55,-11.8,3.2).rotation.z=.21
  const shoulder = new Shape()
  shoulder.moveTo(75,45.5)
  shoulder.lineTo(89,45.5)
  shoulder.bezierCurveTo(92,45.5,96.8,38.8,94,38.8)
  shoulder.lineTo(84,38.8)
  shoulder.bezierCurveTo(80,38.8,77,43,75,45.5)
  const chin = new Shape()
  chin.moveTo(77,-44)
  chin.lineTo(89,-44)
  chin.bezierCurveTo(92,-44,93,-42,94.5,-40)
  chin.lineTo(83,-40)
  chin.bezierCurveTo(80,-40,79,-41,77,-44)
  for(const side of [-1,1]) {
    mold(shoulder,13.5,.65,titanium,0,0,-.9).scale.x=side
    box(13,.52,1,.24,led,side*83,46.12,10.8)
    mold(chin,3.1,1,recess,0,0,8.6).scale.x=side
    mold(chin,.5,.19,side>0?titanium:white,0,0,12.5).scale.x=side
    box(15.4,10.4,12.4,4,black,side*84.1,40.7,-6.6)
    for(let i=0;i<3;i++) box(1.5,4.6,1.6,.73,recess,side*(86+i*2.2),-34.3,11.45)
    disc(2.55,1,recess,side*80.5,-34.9,11.8)
    disc(2.05,.94,graphite,side*80.5,-34.9,12.25)
    decal(7.9,5,side*85.4,-37.6,12.3,side>0?'START':'SELECT')
    // Concave black sockets, mushroom stalk and a rounded thumb pad.
    const x=side>0?86.4:-88.8
    const y=side>0?-6.1:22.1
    disc(10.4,1.5,recess,x,y,11.25)
    ring(9.35,1.12,black,x,y,11.82)
    disc(8.6,1,gloss,x,y,12.3)
    ring(8,.52,graphite,x,y,12.95)
    disc(5.1,3.7,black,x,y,14.5)
    disc(7.3,1.5,rubber,x,y,17.1)
    ring(6.7,.83,black,x,y,17.72)
    mesh(new SphereGeometry(6.43,32,16),rubber,x,y,17.65).scale.z=.236
    ring(5.95,.17,graphite,x,y,18.24)
  }
  decal(6,5.6,86.2,-42.1,13.25,'MENU')
  disc(5.8,.85,recess,-87.45,-23.97,11.8)
  disc(5.35,.68,black,-87.45,-23.97,12.02)
  box(10.3,10.3,2.8,1.15,recess,86.4,-23.7,11.42)
  box(8.9,8.9,1.84,.92,titanium,86.4,-23.7,12.22)
  box(8.3,8.3,1.4,.68,black,86.4,-23.7,12.6)
  for(const x of [98,100]) disc(.54,1.2,x===100?led:recess,x,-14.2,11.36)

  // Silver ABXY keys and the split D-pad sit in offset circular wells.
  disc(10.3,1.1,black,89,21.4,11.24)
  for(const [i,letter] of ['B','Y','X','A'].entries()) {
    const x = 89+8.1*Math.cos(i*Math.PI/2)
    const y = 21.4+8.1*Math.sin(i*Math.PI/2)
    disc(3.7,1.2,recess,x,y,11.45)
    disc(3.27,2.5,gloss,x,y,13)
    ring(2.84,.46,chrome,x,y,14.03)
    disc(2.73,.55,graphite,x,y,14.26)
    decal(4.65,4.65,x,y,14.59,letter)
  }

  disc(12.3,1.16,black,-88.8,-3.92,11.52)
  const arm = new Shape()
  arm.moveTo(-1.2,1.3)
  for(const [a,b] of [[-3.4,3.6],[-3.4,9.3],[-2.45,10.1],[2.45,10.1],[3.4,9.3],[3.4,3.6],[1.2,1.3]]) arm.lineTo(a,b)
  arm.closePath()
  for(let i=0;i<4;i++) {
    const angle=i*Math.PI/2
    mold(arm,1.63,.53,chrome,-88.8,-3.92,12.42).rotation.z=angle
    mold(arm,.1,.08,graphite,-88.8,-3.92,14.58).rotation.z=angle
    // Engraved triangle on each arm.
    for(let j=0;j<3;j++) {
      const t=angle+j*Math.PI*2/3
      box(2.86,.29,.34,.13,chrome,-88.8-7.9*Math.sin(angle)+.81*Math.sin(t),
        -3.92+7.9*Math.cos(angle)-.81*Math.cos(t),14.76).rotation.z=t
    }
  }

  return {
    draw(width:number,height:number,x:number,y:number,z:number) {
      const ratio=Math.min(2,window.devicePixelRatio)
      if(canvas.width!==Math.floor(width*ratio)||canvas.height!==Math.floor(height*ratio)) {
        renderer.setPixelRatio(ratio)
        renderer.setSize(width,height,false)
      }
      camera.aspect=width/height
      // Leave room for the upper and lower rims as the IMU rolls the device.
      const tilt=Math.min(1,Math.abs(x)+Math.abs(y))
      camera.position.z=Math.max(541+63*tilt+946*Math.abs(Math.sin(z)),(1214+84*tilt)/camera.aspect)
      camera.updateProjectionMatrix()
      shell.rotation.set(-.14+x,-.098+y,.014+z,'YXZ')
      // Project an optional instrument layer onto the display plane. The overlay is
      // 220 mm wide in local units, with screen Y pointing down instead of up.
      if(overlay && width && height) {
        const focal = height / (2*Math.tan(camera.fov*Math.PI/360))
        const scale = focal / camera.position.z
        const rotation = shell.rotation
        overlay.style.transform = `perspective(${focal}px) rotateY(${rotation.y}rad) rotateX(${-rotation.x}rad) rotateZ(${-rotation.z}rad) translateZ(${scale*14.76}px) scale(${scale*220/width})`
      }
      renderer.render(scene,camera)
    },
    dispose() {
      for(const part of shell.children) if(part instanceof Mesh) {
        part.geometry.dispose()
        part.material.dispose()
      }
      textures.forEach(t=>t.dispose())
      renderer.dispose()
    },
  }
}

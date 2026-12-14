// GPD Forge — original procedural handheld. All dimensions in mm. GPL-3.0-or-later.
import {
  Scene, Group, SphereGeometry, WebGLRenderer, PerspectiveCamera, Mesh, MeshPhongMaterial,
  MeshBasicMaterial, CanvasTexture, SRGBColorSpace, CylinderGeometry, TorusGeometry,
  HemisphereLight, DirectionalLight, PlaneGeometry, ExtrudeGeometry, Shape,
  type BufferGeometry, type Material,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

function wallpaper(ctx: CanvasRenderingContext2D) {
  const bg = ctx.createLinearGradient(0, 0, 400, 570)
  bg.addColorStop(0, '#255699')
  bg.addColorStop(.56, '#001641')
  bg.addColorStop(1, '#003287')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 1024, 576)
  // Layered glass ribbons. Cubic curves keep the highlights sharp at the horizon.
  for (const [y, a, b, end, alpha] of [
    [280,250,60,-125,.44], [526,420,-35,-145,.85], [435,340,195,-130,.7],
    [650,420,570,215,.95], [565,489,340,-90,1], [565,484,229,316,.9], [746,590,222,350,.65],
  ]) {
    ctx.globalAlpha = alpha
    for (let i = -210; i <= 145; i++) {
      const t = Math.abs(i / (i < 0 ? 210 : 145))
      const f = Math.exp(-t * 4)
      const core = Math.exp(-t * 42)
      ctx.strokeStyle = 'rgba(' + (7+f*36+core*195) + ',' + (24+f*176+core*90) + ',' + (77+Math.sqrt(f)*300) + ',' + (1-t)**2 + ')'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(-5,y+i)
      ctx.bezierCurveTo(348,a+i*.45,377,b+i*1.6,1030,end+i*.45)
      ctx.stroke()
    }
  }
}

export function createConsole(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
  const renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true })
  const scene = new Scene()
  const camera = new PerspectiveCamera(18, 2, 1, 1000)
  const shell = new Group()
  shell.position.set(-6,-4,0)
  scene.add(shell, new HemisphereLight(0xe5f1ff, 0x263951, 1.2))
  for (const [color, intensity, x,y,z] of [
    [0xe0edff, 2.6,-4,6,3], [0x89bfff,7,2,4,-3], [0x238aff,6,6,-2,-2], [0x2678e9,2,0,-4,-1],
  ]) {
    const light = new DirectionalLight(color, intensity)
    light.position.set(x,y,z)
    scene.add(light)
  }

  const textures: CanvasTexture[] = []
  function decal(w:number,h:number,x:number,y:number,z:number,label?:string) {
    const c = document.createElement('canvas')
    c.width = label ? 128 : 1024
    c.height = label ? 128 : 576
    const ctx = c.getContext('2d')!
    if (label) {
      ctx.fillStyle = '#f2f9ff'
      ctx.font = label === 'GPD' ? 'italic bold 52px Arial' : 'bold 110px Arial'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label,64,66)
    } else wallpaper(ctx)
    const map = new CanvasTexture(c)
    map.colorSpace = SRGBColorSpace
    textures.push(map)
    mesh(new PlaneGeometry(w,h),new MeshBasicMaterial({map, transparent: !!label}),x,y,z)
  }
  const finish = (color:number, specular = 0x354664) => new MeshPhongMaterial({ color, specular, shininess: 24 })
  const graphite = finish(0x172031)
  const black = finish(0x080f1b,0x25354e)
  const recess = finish(0x03050a,0x090c10)
  const rubber = finish(0x121924,0x506280)
  const chrome = finish(0x546789,0xaad7ff)
  const led = new MeshBasicMaterial({ color: 0x008aff })
  function mesh(geometry:BufferGeometry, material:Material,x:number,y:number,z:number) {
    const part = new Mesh(geometry,material)
    part.position.set(x,y,z)
    shell.add(part)
    return part
  }
  const box = (w:number,h:number,d:number,r:number,mat:Material,x:number,y:number,z:number) =>
    mesh(new RoundedBoxGeometry(w,h,d,4,r),mat,x,y,z)
  function disc(r:number,d:number,mat:Material,x:number,y:number,z:number) {
    mesh(new CylinderGeometry(r,r+.32,d,48),mat,x,y,z).rotation.x = Math.PI/2
  }
  function ring(r:number,d:number,mat:Material,x:number,y:number,z:number) {
    mesh(new TorusGeometry(r,d,10,64),mat,x,y,z)
  }
  // Split housing, slide rail, screen glass and recessed USB port
  box(216,88,21,10,black,0,0,-5)
  box(216,88,18,9,recess,0,0,-1)
  box(217,89,23,11,graphite,0,0,1)
  box(142,88,9,2,black,0,0,10)
  box(139,.48,.48,.2,chrome,0,43.5,14.6)
  box(141,87,2,1,recess,0,0,14)
  decal(133,74.8,0,1,15.05)
  decal(11,7,0,-39.8,15.1,'GPD')
  box(12,2,4,1,recess,0,-44,-1)
  for (const side of [-1,1]) {
    const x = side*88
    box(30,9,15,4,black,x,42,4)
    box(26,1.5,1,.5,led,x,46.4,6)
    box(37,87,28,13,black,side*90,-1,-2)
    box(38,87,24,12,graphite,side*89.5,0,1)
    box(1,81,2,.4,recess,side*71,0,12)
    for (let i=0;i<3;i++) box(12,1.55,1,.48,recess,x,-36+i*2.3,13)
    box(9,5.5,2.5,1.25,black,x,-25,13.3)
    decal(5,4,x,-25,14.6,side>0?'≡':'⊞')
    disc(1.15,.5,recess,side*78,35,13)
    const y = side>0 ? -9 : 20
    disc(11,1,black,x,y,13)
    ring(9.7,1.1,chrome,x,y,13.5)
    ring(9,.76,led,x,y,14.35)
    disc(8,3,recess,x,y,15)
    disc(6,4,black,x,y,18)
    disc(8,3,rubber,x,y,20)
    ring(7.5,.93,black,x,y,21.2)
    ring(6.45,.36,graphite,x,y,21.65)
    mesh(new SphereGeometry(6.4,32,16),rubber,x,y,21).scale.z=.28
  }
  for (const [i, letter] of ['B','Y','X','A'].entries()) {
    const x = 88+10*Math.cos(i*Math.PI/2)
    const y = 21+10*Math.sin(i*Math.PI/2)
    disc(5.3,.8,recess,x,y,13)
    disc(4.65,3,black,x,y,14.6)
    ring(4,.65,graphite,x,y,15.8)
    decal(5.6,5.6,x,y,16.55,letter)
  }
  const cross = new Shape()
  cross.moveTo(-3,-10)
  for (const [x,y] of [[3,-10],[3,-3],[10,-3],[10,3],[3,3],[3,10],[-3,10],[-3,3],[-10,3],[-10,-3],[-3,-3]]) cross.lineTo(x,y)
  cross.closePath()
  mesh(new ExtrudeGeometry(cross,{depth:3,bevelThickness:.7,bevelSize:.7,bevelSegments:3}),black,-88,-7,13)
  for (let i=0;i<4;i++) {
    const angle = i*Math.PI/2
    decal(3.7,4,-88+7*Math.cos(angle),-7+7*Math.sin(angle),16.8,['›','⌃','‹','⌄'][i])
  }
  return {
    draw(width:number,height:number, x:number,y:number,z:number) {
      const ratio = Math.min(2,window.devicePixelRatio)
      if (canvas.width !== Math.floor(width*ratio) || canvas.height !== Math.floor(height*ratio)) {
        renderer.setPixelRatio(ratio)
        renderer.setSize(width,height,false)
      }
      camera.aspect = width/height
      const tilt = Math.min(1, Math.abs(x)+Math.abs(y))
      camera.position.z = Math.max(348+115*tilt+690*Math.abs(z),(764+82*tilt)/camera.aspect)
      camera.updateProjectionMatrix()
      shell.rotation.set(-.38+x,-.31+y,.048+z,'YXZ')
      renderer.render(scene,camera)
    },
    dispose() {
      for (const part of shell.children) if (part instanceof Mesh) {
        part.geometry.dispose()
        part.material.dispose()
      }
      textures.forEach(t => t.dispose())
      renderer.dispose()
    },
  }
}

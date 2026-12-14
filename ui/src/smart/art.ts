// Local, synchronous artwork for both the Windows notification area and the preview.
export type IconFrame = {
  style: 'nilo' | 'pulse' | 'core'
  mood: 'idle' | 'game' | 'battery' | 'warm' | 'hot' | 'guard' | 'sleep' | 'offline'
  value: string
  fraction: number
  accent: string
  effect?: 'blink' | 'charge' | 'flash'
}

type Paint = string | CanvasGradient
type Context = CanvasRenderingContext2D
const ice = '#e9faff'
const night = '#040d24'
const white = '#ffffff'
const circle = Math.PI * 2
const bolt = 'M58 23 L30 54 Q28 57 32 57 L46 57 L40 77 Q39 80 42 78 L70 46 Q72 43 68 43 L54 43 L60 24 Q61 21 58 23'

function gradient(ctx: Context, top: number, bottom: number, ...colors: string[]) {
  const g = ctx.createLinearGradient(0, top, 0, bottom)
  colors.forEach((color,i) => g.addColorStop(i / (colors.length - 1),color))
  return g
}

function shape(ctx: Context, d: string | Path2D, fill: Paint | null, edge?: Paint, width = 1) {
  const path = typeof d === 'string' ? new Path2D(d) : d
  if (fill) {
    ctx.fillStyle = fill
    ctx.fill(path)
  }
  if (edge) {
    ctx.strokeStyle = edge
    ctx.lineWidth = width
    ctx.stroke(path)
  }
}

function box(x: number, y: number, w: number, h: number, r: number) {
  const p = new Path2D()
  p.roundRect(x,y,w,h,r)
  return p
}

function pulse(ctx: Context, f: IconFrame) {
  const small = ctx.canvas.width <= 32
  const tile = box(1,1,98,98,20)
  shape(ctx,tile,gradient(ctx,0,96,'#1a4789','#091632',night,night),
    gradient(ctx,0,92,'#7bbfff','#142954','#122044'),2)
  if (!small) {
    shape(ctx,'M7 34 Q4 7 22 6 H78 Q93 6 94 23 Q75 9 49 15 Q20 18 7 34',
      gradient(ctx,6,28,'#d7faff70','#497bea00'))
  }
  // Fit the actual ink box, including a third digit and the missing-data mark.
  const text = f.value || '--'
  ctx.font = 'bold 100px Arial, sans-serif'
  const ink = ctx.measureText(text)
  const w = ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight
  const h = ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent
  if (w > 0 && h > 0) {
    ctx.save()
    ctx.translate(50,43)
    ctx.scale(Math.min((small ? 89 : 78)/w,1),Math.min((small ? 62 : 56)/h,1))
    ctx.fillStyle = white
    ctx.fillText(text,(ink.actualBoundingBoxLeft-ink.actualBoundingBoxRight)/2,
      (ink.actualBoundingBoxAscent-ink.actualBoundingBoxDescent)/2)
    ctx.restore()
  }
  ctx.shadowColor = f.accent
  ctx.shadowBlur = ctx.canvas.width * .11
  shape(ctx,box(11,81,78,small ? 13 : 9,6),f.accent)
  if (!small) shape(ctx,box(14,82,72,3,2),'#ffffff99')
}

function core(ctx: Context, f: IconFrame) {
  const small = ctx.canvas.width <= 32
  shape(ctx,box(1,1,98,98,49),gradient(ctx,0,95,'#496298','#11294c','#0e1e40'),'#5797df',1)
  const fraction = f.mood !== 'offline' && Number.isFinite(f.fraction)
    ? Math.max(0,Math.min(1,f.fraction)) : 0
  const ring = new Path2D()
  ring.arc(50,50,42,-circle/4,circle*(fraction-.25))
  if (fraction > 0) {
    shape(ctx,ring,null,f.accent,small ? 14 : 12)
    if (!small) {
      shape(ctx,ring,null,gradient(ctx,0,100,'#ffffff55','#ffffff00','#000b3530'),12)
      const rim = new Path2D()
      rim.arc(50,50,47,-circle/4,circle*(fraction-.25))
      shape(ctx,rim,null,'#ffffff99',1.5)
    }
  }
  shape(ctx,box(15,15,70,70,35),gradient(ctx,10,76,'#163568',night),'#2c5397',1)
  if (!small && fraction > 0) {
    const inner = new Path2D()
    inner.arc(50,50,36,-circle/4,circle*(fraction-.25))
    ctx.save()
    ctx.shadowColor = f.accent
    ctx.shadowBlur = ctx.canvas.width * .07
    shape(ctx,inner,null,f.accent,2.8)
    ctx.restore()
  }
  if (f.mood === 'offline') {
    shape(ctx,'M33 50 H43 M57 50 H67',null,ice,8)
  } else {
    shape(ctx,bolt,gradient(ctx,24,75,white,'#d5e6ff',white,'#93b5f1'),white,small ? 3 : 1)
    if (!small) shape(ctx,'M57 25 L48 49 L32 55Z','#ffffffba')
  }
}

function nilo(ctx: Context, f: IconFrame) {
  const small = ctx.canvas.width <= 32
  const hue = f.accent
  const shell = gradient(ctx,7,94,ice,hue,hue,'#0a1a48',hue)
  const rim = gradient(ctx,10,95,white,hue,ice)
  for (const mirror of [false,true]) {
    ctx.save()
    if (mirror) { ctx.translate(100,0); ctx.scale(-1,1) }
    shape(ctx,'M10 40 Q8 9 17 5 Q24 4 42 18 L14 42 Z',shell,rim,1.5)
    if (!small) shape(ctx,'M16 30 Q14 15 18 11 Q21 10 31 18 Z','#07182e66')
    shape(ctx,box(1,42,17,36,8),shell,rim,1.5)
    ctx.restore()
  }
  const helmet = new Path2D('M6 59 Q5 13 50 12 Q95 13 94 59 Q97 95 66 96 H34 Q3 95 6 59 Z')
  shape(ctx,helmet,shell,rim,2)
  if (!small) {
    shape(ctx,'M12 45 Q24 11 68 18 Q36 20 12 45',gradient(ctx,18,45,white,'#ffffff28'))
    shape(ctx,'M45 14 Q80 14 88 46 Q68 23 45 14','#ffffff38')
  }
  const visor = new Path2D('M12 62 Q12 33 50 33 Q88 33 88 62 Q88 88 66 88 H34 Q12 88 12 62 Z')
  shape(ctx,visor,gradient(ctx,32,90,'#193358','#010516','#050913','#13223e'),rim,small ? 1 : 1.8)
  if (!small) shape(ctx,'M18 53 Q25 34 60 36 Q41 37 18 53','#ffffff36')
  ctx.shadowColor = hue
  ctx.shadowBlur = ctx.canvas.width * .055
  if (f.effect === 'charge') {
    ctx.translate(10,20)
    ctx.scale(.8,.8)
    shape(ctx,bolt,white,ice,1)
    return
  }
  if (f.mood === 'guard') {
    shape(ctx,'M50 45 L68 51 Q68 72 50 81 Q32 72 32 51 Z',white)
    shape(ctx,'M50 55 V64 M50 71 V71.5',null,night,5)
    return
  }
  for (const mirror of [false,true]) {
    ctx.save()
    if (mirror) { ctx.translate(100,0); ctx.scale(-1,1) }
    if (f.effect === 'blink' || f.mood === 'offline') {
      shape(ctx,'M25 63 H42',null,ice,small ? 8 : 5)
    } else if (f.mood === 'sleep') {
      shape(ctx,'M24 60 Q33 72 42 60',null,ice,small ? 8 : 5)
    } else if (f.mood === 'game') {
      shape(ctx,'M23 51 L43 58 Q43 75 30 71 Q20 68 23 51',white)
    } else if (f.mood === 'warm' || f.mood === 'hot') {
      shape(ctx,f.mood === 'hot' ? 'M26 52 L40 49' : 'M26 49 L40 52',null,ice,4)
      shape(ctx,box(26,57,14,18,7),white)
    } else if (f.mood === 'battery') {
      shape(ctx,box(27,52,13,21,7),white)
    } else {
      shape(ctx,'M23 67 Q32 47 42 67',null,white,small ? 8 : 6)
    }
    ctx.restore()
  }
  if (f.mood === 'warm' || f.mood === 'hot') {
    shape(ctx,'M83 37 Q72 57 83 57 Q94 57 83 37',gradient(ctx,36,57,'#187cff','#acf8ff'),white,1.5)
  }
}

/** Paint to a transparent square with no external assets or outstanding frame callbacks. */
export function drawIcon(canvas: HTMLCanvasElement, frame: IconFrame): void {
  const ctx = canvas.getContext('2d')
  if (!ctx || !canvas.width || !canvas.height) return
  ctx.save()
  ctx.resetTransform()
  ctx.clearRect(0,0,canvas.width,canvas.height)
  ctx.scale(canvas.width/100,canvas.height/100)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (frame.style === 'pulse') pulse(ctx,frame)
  else if (frame.style === 'core') core(ctx,frame)
  else nilo(ctx,frame)
  if (frame.effect === 'flash' || (frame.effect === 'charge' && frame.style !== 'nilo')) {
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = '#e5ffff55'
    ctx.fillRect(0,0,100,100)
  }
  ctx.restore()
}

import { ExtrudeGeometry, Group, Mesh, PerspectiveCamera, Scene, ShaderMaterial, Shape, WebGLRenderer } from 'three'

// A studio light rig evaluated analytically. The white strips reflect off the
// rounded bevel, while broader bands appear inside the blue optical coating.
const vertexShader=`
  varying vec3 local;
  varying vec3 viewPos;
  varying vec3 viewNormal;
  varying float face;
  void main(){
    local=position;
    vec4 p=modelViewMatrix*vec4(position,1.);
    viewPos=p.xyz;
    viewNormal=normalMatrix*normal;
    face=abs(normal.z);
    gl_Position=projectionMatrix*p;
  }
`
const fragmentShader=`
  varying vec3 local;
  varying vec3 viewPos;
  varying vec3 viewNormal;
  varying float face;
  float strip(float d,float spread) {
    return 1.-smoothstep(0.,spread,abs(d));
  }
  void main(){
    vec3 N=normalize(viewNormal);
    vec3 V=normalize(-viewPos);
    vec3 R=reflect(-V,N);
    vec2 p=local.xy/vec2(315.,128.);
    float t=p.y*.48+.5;
    float rim=pow(1.-clamp(dot(V,N),0.,1.),2.);
    float edge=1.-smoothstep(.52,.995,face);
    float band=p.x*.47+p.y*.52+R.x*.71+R.y*.33;
    vec3 dark=vec3(.001,.004,.11);
    vec3 blue=vec3(.002,.059,.95);
    vec3 ice=vec3(.05,.48,1.);
    vec3 color=mix(dark,blue,clamp(.32+.52*t+.29*cos(3.6*band),0.,1.));
    color+=vec3(0.,.09,.16)*strip(band+.46,.46);
    color+=ice*.72*strip(p.y-1.+R.y*.12,.44);
    color+=ice*.65*strip(p.y+1.,.22);
    float oblique=R.y-.51*R.x+.22*p.y-.17*p.x;
    float cut=oblique-.47;
    color+=vec3(.16,.34,.73)*smoothstep(-.01,.01,cut)*strip(cut,.33);
    color+=ice*.24*strip(oblique+.45,.18);
    color+=vec3(.64,.9,1.)*.46*strip(band-.48,.023);
    color+=ice*.4*strip(band-.52,.015);
    float facet=p.y+.84*abs(p.x+.24)+.32*R.x-.16;
    color*=.73+.27*smoothstep(-.014,.014,facet);
    color+=vec3(.1,.19,.32)*strip(facet,.016);
    color=mix(color,vec3(.004,.024,.29)+ice*.22*max(N.y,0.),edge*.91);
    float lip=strip(abs(local.z)-13.,3.);
    color+=edge*lip*ice*.55;
    float panel=strip(R.x-.38*R.y-.52,.26)+strip(R.y+.46*R.x-.52,.31);
    float line=strip(R.y-.34*R.x+.33,.10)+strip(R.x+R.y+.65,.11);
    color+=edge*(vec3(.7,.89,1.)*(panel+.86*line)+.15*ice);
    color+=rim*(ice+.56*vec3(.35,.78,1.));
    float chamfer=strip(face-.91,.089);
    color+=chamfer*vec3(.53,.74,1.)*(.52+.43*sin(3.*R.y+2.*p.x));
    gl_FragColor=vec4(color,1.);
    #include <colorspace_fragment>
  }
`

export function buildLogo(canvas:HTMLCanvasElement, paths:number[][]) {
  const context=canvas.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'low-power'})
  if(!context)return
  const renderer=new WebGLRenderer({canvas,context,alpha:true,antialias:true})
  const scene=new Scene()
  const camera=new PerspectiveCamera(24,1,1,6500)
  const mark=new Group()
  scene.add(mark)
  const material=new ShaderMaterial({vertexShader,fragmentShader})
  const shapes=paths.map(points=>{
    const s=new Shape()
    s.moveTo(points[0]-465,215-points[1])
    for(let i=2;i<points.length;i+=2)s.lineTo(points[i]-465,215-points[i+1])
    s.closePath()
    return s
  })
  const geometry=new ExtrudeGeometry(shapes,{depth:27,bevelEnabled:true,bevelThickness:4,
    bevelSize:3.6,bevelOffset:-1.4,bevelSegments:6,curveSegments:1})
  geometry.translate(0,0,-13.5)
  mark.add(new Mesh(geometry,material))
  return {
    draw(w:number,h:number,pitch:number,yaw:number) {
      const dpr=Math.min(window.devicePixelRatio||1,2)
      if(canvas.width!==Math.floor(w*dpr) || canvas.height!==Math.floor(h*dpr)){
        renderer.setPixelRatio(dpr)
        renderer.setSize(w,h,false)
        camera.aspect=w/h
        camera.position.z=Math.max(1110,690/camera.aspect/(2*Math.tan(Math.PI/15)))
        camera.updateProjectionMatrix()
      }
      mark.rotation.set(pitch,yaw,0,'YXZ')
      renderer.render(scene,camera)
    },
    dispose(){
      geometry.dispose()
      material.dispose()
      renderer.dispose()
    },
  }
}

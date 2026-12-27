import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import './Shirt3DStudy.css';

// A deliberately thin, hollow garment shell. No photo planes or hidden mannequin.
function makeShirt() {
  const group = new THREE.Group();
  const fabric = new THREE.MeshStandardMaterial({ color: '#667c9e', roughness: .98, side: THREE.DoubleSide });
  const stitching = new THREE.MeshStandardMaterial({ color: '#526989', roughness: 1 });
  const boundary = (back: boolean) => {
    const points = [[-.28,1.10],[-.61,.98],[-.78,.82],[-1.06,.39],[-.84,.20],[-.66,.45],[-.68,-.84],[.68,-.84],[.66,.45],[.84,.20],[1.06,.39],[.78,.82],[.61,.98],[.28,1.10]].map(([x,y]) => new THREE.Vector2(x,y));
    for (let i=1;i<25;i++) { const x=.28-i/25*.56; points.push(new THREE.Vector2(x,1.10-(back?.065:.245)*Math.sqrt(1-(x/.28)**2))); }
    return points;
  };
  const surface = (v: THREE.Vector2, back: boolean) => {
    const fall = THREE.MathUtils.clamp((1.0-v.y)/1.84,0,1);
    const edge = THREE.MathUtils.clamp((Math.abs(v.x)-.65)/.4,0,1);
    const fold = (.013*Math.sin(v.x*17+fall*1.7)+.006*Math.sin(v.x*29-fall*2.1))*fall;
    return new THREE.Vector3(v.x,v.y+.008*Math.sin(v.x*13)*fall*fall,(back?-1:1)*(.066-edge*.025)+fold);
  };
  function seam(points: THREE.Vector3[], radius=.005) {
    group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),points.length*2,radius,5,false),stitching));
  }
  for (const back of [false,true]) {
    const outline=boundary(back), triangles=THREE.ShapeUtils.triangulateShape(outline,[]), vertices:number[]=[];
    const subdivide=(a:THREE.Vector2,b:THREE.Vector2,c:THREE.Vector2,level:number)=>{
      if (!level) { for(const v of [a,b,c]) vertices.push(...surface(v,back).toArray()); return; }
      const ab=a.clone().lerp(b,.5),bc=b.clone().lerp(c,.5),ca=c.clone().lerp(a,.5);
      subdivide(a,ab,ca,level-1);subdivide(ab,b,bc,level-1);subdivide(ca,bc,c,level-1);subdivide(ab,bc,ca,level-1);
    };
    triangles.forEach(([a,b,c])=>subdivide(outline[a],outline[b],outline[c],4));
    const rawGeometry=new THREE.BufferGeometry();rawGeometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    const geometry=mergeVertices(rawGeometry);rawGeometry.dispose();geometry.computeVertexNormals();
    group.add(new THREE.Mesh(geometry,fabric));
    seam(Array.from({length:41},(_,i)=>surface(new THREE.Vector2(-.67+i/40*1.34,-.822),back)));
    const collar=Array.from({length:41},(_,i)=>{const x=-.28+i/40*.56;return surface(new THREE.Vector2(x,1.10-(back?.065:.245)*Math.sqrt(Math.max(0,1-(x/.28)**2))),back);});
    seam(collar,.012);
    for(const sign of [-1,1]) {
      seam(Array.from({length:20},(_,i)=>surface(new THREE.Vector2(sign*(1.045-i/19*.205),.397-i/19*.177),back)),.005);
    }
  }
  // Sew the silhouette together except the neck, sleeve cuffs and bottom hem.
  const front=boundary(false),back=boundary(true), sides:number[]=[];
  for(let i=0;i<13;i++) {
    if([3,6,9].includes(i)) continue;
    for(let j=0;j<24;j++) {
      const a=front[i].clone().lerp(front[i+1],j/24),b=front[i].clone().lerp(front[i+1],(j+1)/24);
      const c=back[i].clone().lerp(back[i+1],j/24),d=back[i].clone().lerp(back[i+1],(j+1)/24);
      for(const v of [surface(a,false),surface(b,false),surface(c,true),surface(b,false),surface(d,true),surface(c,true)]) sides.push(...v.toArray());
    }
  }
  const sideGeometry=new THREE.BufferGeometry();sideGeometry.setAttribute('position',new THREE.Float32BufferAttribute(sides,3));sideGeometry.computeVertexNormals();group.add(new THREE.Mesh(sideGeometry,fabric));
  const wood = new THREE.MeshStandardMaterial({ color: '#a97b46', roughness: .72 });
  const metal = new THREE.MeshStandardMaterial({ color: '#b7bcb8', metalness: .85, roughness: .25 });
  function rod(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material) {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, a.distanceTo(b), 16), material);
    mesh.position.copy(a).add(b).multiplyScalar(.5); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); group.add(mesh);
  }
  rod(new THREE.Vector3(0, 1.13, 0), new THREE.Vector3(-.62, .89, 0), .035, wood);
  rod(new THREE.Vector3(0, 1.13, 0), new THREE.Vector3(.62, .89, 0), .035, wood);
  rod(new THREE.Vector3(-.62, .89, 0), new THREE.Vector3(.62, .89, 0), .014, wood);
  const hook = [new THREE.Vector3(0, 1.13, 0), new THREE.Vector3(0, 1.28, 0), new THREE.Vector3(.075, 1.39, 0), new THREE.Vector3(.065, 1.52, 0), new THREE.Vector3(-.035, 1.56, 0), new THREE.Vector3(-.10, 1.49, 0)];
  group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hook), 40, .012, 8, false), metal));
  return group;
}

export function Shirt3DStudy() {
  const host = useRef<HTMLDivElement>(null);
  const target = useRef({ yaw: .15, pull: 0 });
  const [yaw, setYaw] = useState(.15), [pull, setPull] = useState(0), [error, setError] = useState(false);
  const change = (nextYaw: number, nextPull: number) => { target.current = { yaw: nextYaw, pull: nextPull }; setYaw(nextYaw); setPull(nextPull); };
  useEffect(() => {
    const element = host.current!;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setError(true); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); renderer.setClearColor(0x000000, 0); renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('aria-label', 'Drag blue shirt horizontally to rotate, down to pull forward'); renderer.domElement.setAttribute('role', 'img');
    element.appendChild(renderer.domElement);
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, 1, .1, 50);
    camera.position.set(0, .30, 6); camera.lookAt(0, .22, 0);
    scene.add(new THREE.HemisphereLight('#ffffff', '#8a8073', 2.6));
    const key = new THREE.DirectionalLight('#fff6e8', 3.0); key.position.set(-3, 4, 4); scene.add(key);
    const fill = new THREE.DirectionalLight('#d7e4ff', 1.1); fill.position.set(3, 1, -3); scene.add(fill);
    const shirt = makeShirt(); scene.add(shirt);
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(.018, .018, 3.4, 20), new THREE.MeshStandardMaterial({ color: '#afb5ac', metalness: .55, roughness: .37 }));
    rail.rotation.z = Math.PI / 2; rail.position.set(0, 1.49, -.015); scene.add(rail);
    let needsRender = true;
    const resize = new ResizeObserver(() => { const width = element.clientWidth, height = element.clientHeight; renderer.setSize(width, height); camera.aspect = width / height; camera.position.z = Math.max(5.3, 3.8 / camera.aspect); camera.updateProjectionMatrix(); needsRender = true; }); resize.observe(element);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0, last = 0, currentPull = 0;
    const draw = (time: number) => {
      const dt = Math.min((time - last) / 1000, .05); last = time;
      const factor = reduced.matches ? 1 : 1 - Math.exp(-16 * dt);
      const moving = Math.abs(target.current.yaw - shirt.rotation.y) > .0002 || Math.abs(target.current.pull - currentPull) > .0002 || Math.abs(shirt.rotation.z) > .0002;
      shirt.rotation.y += (target.current.yaw - shirt.rotation.y) * factor;
      currentPull += (target.current.pull - currentPull) * factor;
      shirt.position.set(0, -currentPull * .20, currentPull * .65);
      shirt.rotation.z = Math.sin(shirt.rotation.y - target.current.yaw) * .035;
      if (moving || needsRender) { renderer.render(scene, camera); needsRender = false; }
      frame = requestAnimationFrame(draw);
    }; frame = requestAnimationFrame(draw);
    let gesture: { id: number; x: number; y: number; yaw: number; pull: number; axis?: 'x' | 'y' } | null = null;
    const down = (e: PointerEvent) => { if (e.button !== 0) return; gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, ...target.current }; element.setPointerCapture(e.pointerId); element.classList.add('is-dragging'); };
    const move = (e: PointerEvent) => { if (!gesture || gesture.id !== e.pointerId) return; const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y; if (!gesture.axis && Math.hypot(dx, dy) > 5) gesture.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; if (gesture.axis === 'x') change(gesture.yaw + dx * .012, target.current.pull); if (gesture.axis === 'y') change(target.current.yaw, THREE.MathUtils.clamp(gesture.pull + dy / 160, 0, 1)); };
    const end = (e: PointerEvent) => { if (!gesture || e.pointerId !== gesture.id) return; if (e.type === 'pointercancel') change(gesture.yaw, gesture.pull); else if (gesture.axis === 'y') change(target.current.yaw, target.current.pull > .45 ? 1 : 0); gesture = null; element.classList.remove('is-dragging'); if (element.hasPointerCapture(e.pointerId)) element.releasePointerCapture(e.pointerId); };
    element.addEventListener('pointerdown', down); element.addEventListener('pointermove', move); element.addEventListener('pointerup', end); element.addEventListener('pointercancel', end);
    return () => { cancelAnimationFrame(frame); resize.disconnect(); element.removeEventListener('pointerdown', down); element.removeEventListener('pointermove', move); element.removeEventListener('pointerup', end); element.removeEventListener('pointercancel', end); const materials = new Set<THREE.Material>(); scene.traverse(object => { if (object instanceof THREE.Mesh) { object.geometry.dispose(); (Array.isArray(object.material) ? object.material : [object.material]).forEach(m => materials.add(m)); } }); materials.forEach(m => m.dispose()); renderer.dispose(); renderer.domElement.remove(); };
  }, []);
  return <section className="shirt-study" data-testid="shirt-3d-study" data-yaw={yaw.toFixed(3)} data-pull={pull.toFixed(3)}>
    <div className="shirt-study-stage" ref={host}>{error && <p>3D rendering is unavailable in this browser.</p>}<span className="shirt-study-hint">Drag to turn · Pull down to lift</span></div>
    <div className="shirt-study-controls"><label>Turn<input aria-label="Rotate 3D shirt" type="range" min={-180} max={180} value={Math.atan2(Math.sin(yaw), Math.cos(yaw)) * 180 / Math.PI} onChange={e => change(Number(e.target.value) * Math.PI / 180, pull)} /></label><label>Pull<input aria-label="Pull 3D shirt forward" type="range" min={0} max={100} value={pull * 100} onChange={e => change(yaw, Number(e.target.value) / 100)} /></label><button type="button" onClick={() => change(.15, 0)}>Return to rail</button></div>
    <p className="shirt-study-note">Washed blue tee · Approximate 3D shape, based on your shirt.</p>
  </section>;
}

// The three.js scene of the build tool: meshes, markers, picking, camera.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { acceleratedRaycast } from "three-mesh-bvh";
import type { Placed } from "@/lib/build3d";
import type { Loaded } from "./geometry";

export const MARKER_COLOR: Record<string, number> = {
  shaft5: 0xffb020,
  "pin-short": 0x35d07f,
  "pin-long": 0x19c2d8,
  "pin-short-pattern": 0xc084fc,
  "pin-long-pattern": 0xf472b6,
};
export const RED = new THREE.Color("#e5484d");
/** how a placed part is drawn: normal, see-through, or not at all */
export type Look = "solid" | "ghost" | "hidden";
export const GHOST_OPACITY = 0.22;
/** the see-through copy of what a click would place */
export const PREVIEW_OPACITY = 0.45;
/** a see-through part rises to this while the pointer is over it (in the view or the list) */
const GHOST_HOVER_OPACITY = 0.55;
/** a hidden part is drawn see-through at this while its row is hovered */
const REVEAL_OPACITY = 0.4;
/** hover tint: warm, so it reads on the grey and the blue parts and never looks like selection (blue) or a collision (red) */
const HOVER_EMISSIVE = 0xffb84d;
const SELECT_EMISSIVE = 0x1f4fd8;

/** Pooled see-through meshes that share cached geometry and are never picked. */
class Overlay {
  group = new THREE.Group();
  private pool: THREE.Mesh[] = [];
  constructor(private opacity: number, private emissive: number, private emissiveIntensity: number, renderOrder: number) {
    this.group.renderOrder = renderOrder;
  }
  set(items: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; color: string }[]) {
    while (this.pool.length < items.length) {
      const m = new THREE.Mesh(
        undefined,
        new THREE.MeshStandardMaterial({
          transparent: true,
          opacity: this.opacity,
          depthWrite: false,
          roughness: 0.55,
          metalness: 0.05,
          emissive: this.emissive,
          emissiveIntensity: this.emissiveIntensity,
        }),
      );
      m.matrixAutoUpdate = false;
      m.renderOrder = this.group.renderOrder;
      m.raycast = () => {};
      this.group.add(m);
      this.pool.push(m);
    }
    this.pool.forEach((m, i) => {
      const it = items[i];
      m.visible = !!it;
      if (!it) return;
      if (m.geometry !== it.geometry) m.geometry = it.geometry;
      (m.material as THREE.MeshStandardMaterial).color.set(it.color);
      m.matrix.copy(it.matrix);
      m.matrixWorldNeedsUpdate = true;
    });
  }
  meshes() {
    return this.pool.filter((m) => m.visible);
  }
}


interface Marker {
  pos: THREE.Vector3;
  type: string;
  mesh: THREE.Mesh;
}

export class BuildScene {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
  controls: OrbitControls;
  /** Z-up build frame inside three's Y-up world */
  root = new THREE.Group();
  markerRoot = new THREE.Group();
  /** the ghost of what a click would place; child of root, never raycast */
  private preview = new Overlay(PREVIEW_OPACITY, SELECT_EMISSIVE, 0.25, 2);
  previewRoot = this.preview.group;
  /** hidden parts shown see-through while hovered */
  private reveal = new Overlay(REVEAL_OPACITY, HOVER_EMISSIVE, 0.22, 1);
  private ring: THREE.Mesh;
  private active: number | null = null;
  meshes = new Map<number, THREE.Mesh>();
  markers: Marker[] = [];
  grid = new THREE.GridHelper(400, 40, 0x3a3f4b, 0x262a33);
  private raycaster = new THREE.Raycaster();
  private dirty = true;
  private raf = 0;
  private ro: ResizeObserver;

  constructor(private el: HTMLDivElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x15171c);
    el.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    this.root.rotation.x = -Math.PI / 2;
    this.scene.add(this.root);
    this.root.add(this.markerRoot);
    this.root.add(this.previewRoot);
    this.root.add(this.reveal.group);
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(1, 1.35, 40),
      new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, side: THREE.DoubleSide }),
    );
    this.ring.renderOrder = 1000;
    this.ring.visible = false;
    this.ring.raycast = () => {};
    this.markerRoot.add(this.ring);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x60656f, 1.2));
    for (const [x, y, z, i] of [[1, 1.2, 1, 1.3], [-1, 0.4, -1, 0.5], [0.2, -1, -0.3, 0.7]] as const) {
      const d = new THREE.DirectionalLight(0xffffff, i);
      d.position.set(x, y, z);
      this.scene.add(d);
    }
    this.grid.position.y = -0.05;
    this.scene.add(this.grid);
    this.camera.position.set(170, 130, 190);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener("change", () => (this.dirty = true));
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.controls.update();
      if (this.dirty) {
        this.dirty = false;
        if (this.ring.visible) {
          // the ring faces the camera
          this.root.updateMatrixWorld();
          const q = new THREE.Quaternion();
          this.root.getWorldQuaternion(q);
          this.ring.quaternion.copy(q.invert().multiply(this.camera.quaternion));
        }
        this.renderer.render(this.scene, this.camera);
      }
    };
    loop();
  }

  touch() {
    this.dirty = true;
  }

  resize() {
    const w = this.el.clientWidth || 300, h = this.el.clientHeight || 300;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  setPart(p: Placed, l: Loaded, color: string) {
    let m = this.meshes.get(p.uid);
    if (!m) {
      m = new THREE.Mesh(l.geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 }));
      m.raycast = acceleratedRaycast;
      m.matrixAutoUpdate = false;
      m.userData.uid = p.uid;
      this.meshes.set(p.uid, m);
      this.root.add(m);
    }
    if (m.geometry !== l.geometry) m.geometry = l.geometry;
    m.userData.color = color;
    m.matrix.copy(p.matrix);
    m.matrixWorldNeedsUpdate = true;
    this.dirty = true;
  }

  /** the grid sits under the lowest point of the build */
  setFloor(z: number) {
    this.grid.position.y = (Number.isFinite(z) ? z : 0) - 0.05;
    this.dirty = true;
  }

  removeMissing(keep: Set<number>) {
    for (const [uid, m] of this.meshes) {
      if (!keep.has(uid)) {
        this.root.remove(m);
        (m.material as THREE.Material).dispose();
        this.meshes.delete(uid);
      }
    }
    this.dirty = true;
  }

  /** Colours and looks. Hovered parts brighten; a hovered see-through part rises in opacity and a
   *  hovered hidden part is drawn see-through (as an overlay, so the mesh itself stays hidden). */
  paint(selected: Set<number>, colliding: Set<number>, look: Record<number, Look> = {}, hover: Set<number> = new Set()) {
    const reveal: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; color: string }[] = [];
    for (const [uid, m] of this.meshes) {
      const mat = m.material as THREE.MeshStandardMaterial;
      const lk = look[uid] ?? "solid";
      const hov = hover.has(uid);
      m.visible = lk !== "hidden";
      m.userData.look = lk;
      const ghost = lk === "ghost";
      if (mat.transparent !== ghost) {
        mat.transparent = ghost;
        mat.needsUpdate = true;
      }
      mat.opacity = ghost ? (hov ? GHOST_HOVER_OPACITY : GHOST_OPACITY) : 1;
      mat.depthWrite = !ghost;
      m.renderOrder = ghost ? 1 : 0;
      const color = colliding.has(uid) ? "#e5484d" : (m.userData.color as string);
      if (colliding.has(uid)) mat.color.copy(RED);
      else mat.color.set(m.userData.color as string);
      const sel = selected.has(uid);
      mat.emissive.set(sel ? SELECT_EMISSIVE : hov ? HOVER_EMISSIVE : 0x000000);
      mat.emissiveIntensity = sel ? (hov ? 0.75 : 0.55) : hov ? 0.3 : 0;
      if (hov && lk === "hidden") reveal.push({ geometry: m.geometry, matrix: m.matrix, color });
    }
    this.reveal.set(reveal);
    this.dirty = true;
  }

  /** The see-through copy of what a click would place, or null to clear it. */
  setPreview(items: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; color: string }[] | null) {
    this.preview.set(items ?? []);
    this.dirty = true;
  }

  previewMeshes() {
    return this.preview.meshes();
  }

  revealMeshes() {
    return this.reveal.meshes();
  }

  /** Grow and ring one marker (no rebuild); null for none. */
  setActiveMarker(i: number | null) {
    if (i !== null && !this.markers[i]) i = null;
    if (i === this.active) return;
    const prev = this.active !== null ? this.markers[this.active] : undefined;
    if (prev) {
      prev.mesh.scale.setScalar(1);
      (prev.mesh.material as THREE.MeshBasicMaterial).opacity = 0.85;
    }
    this.active = i;
    const m = i !== null ? this.markers[i] : undefined;
    if (m) {
      m.mesh.scale.setScalar(1.5);
      (m.mesh.material as THREE.MeshBasicMaterial).opacity = 1;
      m.mesh.geometry.computeBoundingSphere();
      const r = m.mesh.geometry.boundingSphere!.radius * 1.5 + 0.8;
      this.ring.position.copy(m.pos);
      this.ring.scale.setScalar(r);
      this.ring.visible = true;
    } else this.ring.visible = false;
    this.dirty = true;
  }

  setMarkers(list: { pos: THREE.Vector3; type: string; active?: boolean }[]) {
    for (const m of this.markers) {
      this.markerRoot.remove(m.mesh);
      m.mesh.geometry.dispose();
      (m.mesh.material as THREE.Material).dispose();
    }
    this.active = null;
    this.ring.visible = false;
    this.markers = list.map((c) => {
      const pattern = c.type.endsWith("pattern");
      const g = pattern ? new THREE.OctahedronGeometry(4.2) : new THREE.SphereGeometry(c.type === "shaft5" ? 3.6 : 2.6, 16, 12);
      const mesh = new THREE.Mesh(
        g,
        new THREE.MeshBasicMaterial({
          color: MARKER_COLOR[c.type] ?? 0xffffff,
          depthTest: false,
          transparent: true,
          opacity: c.active ? 1 : 0.85,
        }),
      );
      mesh.renderOrder = 999;
      mesh.position.copy(c.pos);
      if (c.active) mesh.scale.setScalar(1.4);
      this.markerRoot.add(mesh);
      return { pos: c.pos, type: c.type, mesh };
    });
    this.dirty = true;
  }

  /** marker positions on screen (CSS px inside the canvas) */
  markerScreen(): { x: number; y: number; depth: number }[] {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.scene.updateMatrixWorld(true);
    return this.markers.map((m) => {
      const v = m.pos.clone().applyMatrix4(this.root.matrixWorld).project(this.camera);
      return { x: ((v.x + 1) / 2) * rect.width, y: ((1 - v.y) / 2) * rect.height, depth: v.z };
    });
  }

  /** The marker nearest the pointer on screen, within reach; -1 if none. */
  pickMarker(clientX: number, clientY: number): number {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    const reach = Math.max(18, Math.min(30, rect.width / 22));
    let best = -1, bestD = Infinity;
    this.markerScreen().forEach((s, i) => {
      if (s.depth > 1) return;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < reach && d < bestD) {
        best = i;
        bestD = d;
      }
    });
    return best;
  }

  pick(clientX: number, clientY: number): { marker: number } | { uid: number } | null {
    const best = this.pickMarker(clientX, clientY);
    if (best >= 0) return { marker: best };
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    this.raycaster.setFromCamera(new THREE.Vector2((x / rect.width) * 2 - 1, -(y / rect.height) * 2 + 1), this.camera);
    // hidden parts can't be hit; a see-through part is only hit when no solid part is under the pointer
    const hits = this.raycaster.intersectObjects([...this.meshes.values()].filter((m) => m.visible), false);
    const hit = hits.find((h) => h.object.userData.look !== "ghost") ?? hits[0];
    return hit ? { uid: hit.object.userData.uid as number } : null;
  }

  fit() {
    this.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const anyShown = [...this.meshes.values()].some((o) => o.visible);
    for (const m of this.meshes.values()) {
      if (anyShown && !m.visible) continue;
      m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrix).applyMatrix4(this.root.matrixWorld));
    }
    if (box.isEmpty()) return;
    const c = box.getCenter(new THREE.Vector3());
    const r = Math.max(30, box.getSize(new THREE.Vector3()).length() / 2);
    const t = Math.tan((this.camera.fov / 2) * (Math.PI / 180));
    const dist = (r / t / Math.min(1, this.camera.aspect)) * 1.15;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.camera.position.copy(c).addScaledVector(dir, dist);
    this.camera.near = Math.max(0.5, dist / 200);
    this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(c);
    this.controls.update();
    this.dirty = true;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

"use client";
// Single-part 3D viewer: shows one STL (by URL) or one ready-made geometry,
// centred and framed, with orbit controls. Used by the parts catalogue and the
// drive shaft builder.
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { parseStl } from "@/lib/stl";

function Fit({ geometry, color, refit }: { geometry: THREE.BufferGeometry; color: string; refit: boolean }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const controls = useRef<OrbitControlsImpl>(null);
  const framed = useRef(false);
  const geo = useMemo(() => {
    const g = geometry.clone();
    g.computeBoundingBox();
    const c = g.boundingBox!.getCenter(new THREE.Vector3());
    g.translate(-c.x, -c.y, -c.z);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }, [geometry]);

  useEffect(() => {
    if (framed.current && !refit) return;
    framed.current = true;
    const r = geo.boundingSphere?.radius || 20;
    // frame the bounding box (scene is Y-up: model x, z, -y) so long thin parts fit too
    const bb = new THREE.Box3().setFromBufferAttribute(geo.getAttribute("position") as THREE.BufferAttribute);
    const ext = bb.getSize(new THREE.Vector3());
    const fov = camera instanceof THREE.PerspectiveCamera ? camera.fov : 50;
    const t = Math.tan(((fov / 2) * Math.PI) / 180);
    const aspect = size.width / Math.max(1, size.height);
    const halfH = Math.max(ext.z, ext.y) / 2; // screen height ~ model z (up) and depth
    const halfW = Math.hypot(ext.x, ext.y) / 2;
    const dist = Math.max(halfH / t, halfW / (t * aspect), r * 0.8) * 1.35;
    const dir = new THREE.Vector3(0.55, 0.45, 0.7).normalize();
    camera.position.copy(dir.multiplyScalar(dist));
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.near = r / 200;
      camera.far = r * 200;
      camera.updateProjectionMatrix();
    }
    controls.current?.target.set(0, 0, 0);
    controls.current?.update();
  }, [geo, camera, refit, size.width, size.height]);

  return (
    <>
      <hemisphereLight args={[0xffffff, 0x60656f, 1.2]} />
      <directionalLight position={[1, 1.2, 1]} intensity={1.3} />
      <directionalLight position={[-1, 0.4, -1]} intensity={0.5} />
      <directionalLight position={[0.2, -1, -0.3]} intensity={0.7} />
      {/* parts are modelled Z-up; the scene is Y-up */}
      <mesh geometry={geo} rotation={[-Math.PI / 2, 0, 0]}>
        <meshStandardMaterial color={color} roughness={0.55} metalness={0.05} />
      </mesh>
      <OrbitControls ref={controls} makeDefault enableDamping />
    </>
  );
}

export default function MeshViewer({
  url,
  geometry,
  color = "#7f8cff",
  className = "h-80 w-full",
  refit = false,
}: {
  url?: string;
  geometry?: THREE.BufferGeometry;
  color?: string;
  className?: string;
  /** re-frame the camera whenever the geometry changes */
  refit?: boolean;
}) {
  const [loaded, setLoaded] = useState<THREE.BufferGeometry | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!url) return;
    let alive = true;
    setLoaded(null);
    setError(false);
    fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
      .then((buf) => alive && setLoaded(parseStl(buf).geometry))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [url]);

  const g = geometry ?? loaded;
  return (
    <div className={`relative overflow-hidden rounded-xl bg-[#15171c] ${className}`} data-testid="mesh-viewer">
      {g ? (
        <Canvas camera={{ fov: 40, position: [60, 40, 60] }} gl={{ antialias: true, preserveDrawingBuffer: true }}>
          <Fit geometry={g} color={color} refit={refit} />
        </Canvas>
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-white/40">
          {error ? "The 3D model could not be loaded." : "Loading 3D model..."}
        </div>
      )}
    </div>
  );
}

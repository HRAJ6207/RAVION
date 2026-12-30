import * as THREE from 'three';

interface PoolEntry<T> {
  resource: T;
  refCount: number;
}

class RavionResourcePool {
  private geometries = new Map<string, PoolEntry<THREE.BufferGeometry>>();
  private textures = new Map<string, PoolEntry<THREE.Texture>>();

  acquireGeometry(key: string, factory: () => THREE.BufferGeometry): THREE.BufferGeometry {
    const existing = this.geometries.get(key);
    if (existing) {
      existing.refCount += 1;
      return existing.resource;
    }
    const resource = factory();
    this.geometries.set(key, { resource, refCount: 1 });
    return resource;
  }

  releaseGeometry(key: string): void {
    const entry = this.geometries.get(key);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      entry.resource.dispose();
      this.geometries.delete(key);
    }
  }

  acquireProceduralLuminanceMap(
    key: string,
    width: number,
    height: number,
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
  ): THREE.CanvasTexture {
    const existing = this.textures.get(key);
    if (existing) {
      existing.refCount += 1;
      return existing.resource as THREE.CanvasTexture;
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      draw(ctx, width, height);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.needsUpdate = true;
    this.textures.set(key, { resource: texture, refCount: 1 });
    return texture;
  }

  releaseTexture(key: string): void {
    const entry = this.textures.get(key);
    if (!entry) return;
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      entry.resource.dispose();
      this.textures.delete(key);
    }
  }

  disposeAll(): void {
    this.geometries.forEach((entry) => entry.resource.dispose());
    this.textures.forEach((entry) => entry.resource.dispose());
    this.geometries.clear();
    this.textures.clear();
  }
}

export const resourcePool = new RavionResourcePool();

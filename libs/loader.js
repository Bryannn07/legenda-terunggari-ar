import { GLTFLoader } from "./three.js-r132/examples/jsm/loaders/GLTFLoader.js";
import * as THREE from "./three.js-r132/build/three.module.js";

export const loadGLTF = (path, onProgress) => {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.load(
      path,
      (gltf) => resolve(gltf),
      (evt) => {
        if (onProgress && evt.total > 0) {
          onProgress(Math.min(100, Math.round((evt.loaded / evt.total) * 100)));
        }
      },
      (err) => reject(err)
    );
  });
};

export const loadAudio = (path) => {
  return new Promise((resolve, reject) => {
    const loader = new THREE.AudioLoader();
    loader.load(path, (buffer) => resolve(buffer), undefined, (err) => reject(err));
  });
};

export const loadVideo = (path) => {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.addEventListener("loadedmetadata", () => {
      video.setAttribute("playsinline", "");
      resolve(video);
    });
    video.addEventListener("error", reject);
    video.src = path;
  });
};

export const loadTexture = (path) => {
  return new Promise((resolve, reject) => {
    const loader = new THREE.TextureLoader();
    loader.load(path, (texture) => resolve(texture), undefined, (err) => reject(err));
  });
};

export const loadTextures = (paths) => {
  return Promise.all(paths.map((p) => loadTexture(p)));
};

# Legenda Terunggari — Buku Cerita AR

> **Penjaga Sungai Kinabatangan**  
> An interactive WebAR storybook bringing Sabahan folklore to life through 3D scenes, ambient rainforest audio, and multilingual narration.  
> *UMSKAL • Studio 2 AR Project*

**Live Website:** [https://tourmaline-youtiao-259980.netlify.app/](https://tourmaline-youtiao-259980.netlify.app/)

---

## About the Project

**Legenda Terunggari** is a browser-based Augmented Reality (WebAR) experience designed to accompany a physical storybook. By scanning the image marker on each page of the book using a phone or webcam, readers can explore **12 interactive 3D environments**, read along with the story, and listen to narration in three languages.

## Key Features

- **Image-Tracked WebAR:** Scan each storybook page marker to reveal its corresponding 3D scene directly in the browser — no app download required.
- **12 Interactive 3D Worlds:** Custom `.glb` 3D scenes rendered in real time with Three.js.
- **Multilingual Narration:** Switch between **Bahasa Melayu (BM)**, **English (EN)**, and **Bahasa Sungai**.
- **Immersive Audio:** Rainforest sound effects paired with synchronized story text and narration.

## Built With

- **HTML5, CSS3 & JavaScript (ES Modules)**
- **MindAR** (`mindar-image-three`) — browser-based image tracking
- **Three.js (r132)** — 3D rendering and animations

## Project Structure

```text
.
├── index.html          # Main entry point & welcome / AR views
├── styles.css          # Layout and UI styling
├── main.js             # MindAR camera setup, 3D scene logic & audio controls
├── story-data.js       # Story scripts & multilingual content
├── assets/
│   ├── model/          # 3D .glb models for each storybook page
│   ├── sounds/         # Narration & ambient audio files
│   └── targets/        # MindAR image tracking target files
└── libs/
    ├── mindar/         # MindAR library
    ├── three.js-r132/  # Three.js library
    └── loader.js       # 3D model loader helpers
```

## How to Run Locally

Because WebAR requires camera access and ES modules, open the project through a local web server (not by double-clicking `index.html`):

1. Clone or download this repository.
2. Open the folder in **VS Code** and launch it using the **Live Server** extension, **or** place it inside **XAMPP** (`htdocs`) / run a local server such as:
   ```bash
   npx serve .
   ```
3. Open the local URL in your browser, allow camera access, and point the camera at the storybook page markers.

---

*Created by Bryan Jailis — Studio 2 AR Project.*

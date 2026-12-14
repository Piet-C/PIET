"use client"

import { useEffect, useRef } from "react"

// A slowly turning sphere of photos. Drag or flick to spin it, click a photo to open it.
// `photos` is every photo, `visible` is the current filter selection: only those float,
// the rest fade out. Opening a photo is handled by the page (onOpen): the clicked photo
// glides from the sphere to full size, and on close it glides back to its place.

export type SpherePhoto = {
  id: string
  title: string
  image_url: string
  thumb_url?: string | null
}

type Item = {
  el: HTMLDivElement
  ratio: number
  w: number
  h: number
  v: number[] // current spot on the sphere
  t: number[] // target spot on the sphere
  ws: number // this photo's own extra speed, so photos overtake each other
  phase: number
  visible: boolean
  loaded: boolean
}

const MAX_VISIBLE = 40
const CRUISE = 0.0012

function rand(seed: number) {
  const s = Math.sin(seed * 999.13) * 43758.5453
  return s - Math.floor(s)
}

function seedOf(id: string) {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return Math.abs(h) % 100000
}

function mul(A: number[], B: number[]) {
  const C = new Array(9)
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]
  return C
}

// A very plain planet: one thin circle, and one faint line around its middle that turns with the photos.
function drawOutline(canvas: HTMLCanvasElement, M: number[], R: number, P: number, cx: number, cy: number) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const W = window.innerWidth
  const H = window.innerHeight
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr)
    canvas.height = Math.round(H * dpr)
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, W, H)
  const rp = R * 0.86
  const edge = (rp * P) / Math.sqrt(P * P - rp * rp)
  ctx.lineWidth = 1
  ctx.strokeStyle = "rgba(255,255,255,0.14)"
  ctx.beginPath()
  ctx.arc(cx, cy, edge, 0, Math.PI * 2)
  ctx.stroke()
  // the middle line: brighter on the near side, almost gone on the far side
  const steps = 120
  let prev: number[] | null = null
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2
    const v = [Math.cos(a), 0, Math.sin(a)]
    const x = (M[0] * v[0] + M[1] * v[1] + M[2] * v[2]) * rp
    const y = (M[3] * v[0] + M[4] * v[1] + M[5] * v[2]) * rp
    const z = (M[6] * v[0] + M[7] * v[1] + M[8] * v[2]) * rp
    const sc = P / (P - z)
    const pt = [cx + x * sc, cy + y * sc, z]
    if (prev) {
      ctx.strokeStyle = `rgba(255,255,255,${(prev[2] + pt[2] > 0 ? 0.1 : 0.035).toFixed(3)})`
      ctx.beginPath()
      ctx.moveTo(prev[0], prev[1])
      ctx.lineTo(pt[0], pt[1])
      ctx.stroke()
    }
    prev = pt
  }
}

function box(r: { left: number; top: number; width: number; height: number }) {
  return { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }
}

function makeClone(src: string) {
  const c = document.createElement("img")
  c.src = src
  c.alt = ""
  Object.assign(c.style, {
    position: "fixed", zIndex: "70", objectFit: "cover", pointerEvents: "none",
    boxShadow: "0 30px 90px rgba(0,0,0,0.8)",
  })
  document.body.appendChild(c)
  return c
}

// A photo only appears once its image has loaded, so the sphere never shows empty frames.
function showOrHide(it: Item) {
  const on = it.visible && it.loaded
  it.el.style.opacity = on ? "1" : "0"
  it.el.style.pointerEvents = on ? "auto" : "none"
}

function baseSize() {
  return window.innerWidth < 700 ? 115 : Math.min(220, window.innerWidth * 0.155)
}

function sizeItem(it: Item) {
  const base = baseSize() * (0.8 + rand(seedOf(it.el.dataset.id ?? "")) * 0.4)
  const r = it.ratio
  it.w = r >= 1 ? base * Math.min(r, 1.6) : base * Math.max(r, 0.65)
  it.h = it.w / r
  it.el.style.width = `${it.w}px`
  it.el.style.height = `${it.h}px`
}

export default function FloatingSphere({
  photos,
  visible,
  onOpen,
  paused,
  activeId,
}: {
  photos: SpherePhoto[]
  visible: SpherePhoto[]
  onOpen: (photo: SpherePhoto) => void
  paused: boolean
  activeId: string | null
}) {
  const fieldRef = useRef<HTMLDivElement>(null)
  const outlineRef = useRef<HTMLCanvasElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const itemsRef = useRef(new Map<string, Item>())
  const onOpenRef = useRef(onOpen)
  const pausedRef = useRef(paused)
  const photosRef = useRef(photos)
  const activeIdRef = useRef(activeId)
  const prevActiveRef = useRef<string | null>(null)
  const lastShownRef = useRef<{ id: string; rect: DOMRect } | null>(null)
  const closedAtRef = useRef(0)
  // The stand-in photo of an opening that is still waiting for the full-size original.
  const openingRef = useRef<{ id: string; clone: HTMLImageElement; el: HTMLDivElement } | null>(null)

  useEffect(() => {
    onOpenRef.current = onOpen
    pausedRef.current = paused
    photosRef.current = photos
    activeIdRef.current = activeId
  })

  // When the viewer closes, glide the last shown photo back to its place in the sphere.
  useEffect(() => {
    const prev = prevActiveRef.current
    prevActiveRef.current = activeId
    if (!prev || activeId) return
    closedAtRef.current = performance.now()
    const opening = openingRef.current
    openingRef.current = null
    let last = lastShownRef.current
    lastShownRef.current = null
    if (opening) {
      // Closed before the original had loaded: the stand-in is what is on screen, so fly that one back.
      const rect = opening.clone.getBoundingClientRect()
      opening.clone.getAnimations().forEach((a) => a.cancel())
      opening.clone.remove()
      opening.el.style.visibility = ""
      last = { id: opening.id, rect }
    }
    if (!last || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const it = itemsRef.current.get(last.id)
    if (!it || !it.visible) return
    const to = it.el.getBoundingClientRect()
    const onScreen = to.right > 0 && to.left < window.innerWidth && to.bottom > 0 && to.top < window.innerHeight
    if (!onScreen) return
    const src = it.el.querySelector("img")?.src
    if (!src) return
    const clone = makeClone(src)
    it.el.style.visibility = "hidden"
    clone
      .animate([{ ...box(last.rect), borderRadius: "28px" }, { ...box(to), borderRadius: "6px" }], {
        duration: 650, easing: "cubic-bezier(.16,1,.3,1)", fill: "forwards",
      })
      .finished.then(() => {
        it.el.style.visibility = ""
        clone.remove()
      })
  }, [activeId])

  const visibleKey = visible.slice(0, MAX_VISIBLE).map((p) => p.id).join(",")

  // Keep the list of floating photos in step with the filter and spread them over the sphere.
  useEffect(() => {
    const field = fieldRef.current
    if (!field) return
    const items = itemsRef.current
    const seen = new Set<string>()
    field.querySelectorAll<HTMLDivElement>("[data-id]").forEach((el) => {
      const id = el.dataset.id as string
      seen.add(id)
      let it = items.get(id)
      if (!it || it.el !== el) {
        const s = seedOf(id)
        it = {
          el, ratio: 1.5, w: 0, h: 0, v: [0, 0, 1], t: [0, 0, 1],
          ws: (rand(s + 21) - 0.5) * 0.05, phase: rand(s + 7) * 6.28, visible: false, loaded: false,
        }
        el.style.opacity = "0"
        const img = el.querySelector("img")
        if (img && img.complete && img.naturalWidth) {
          it.ratio = img.naturalWidth / img.naturalHeight
          it.loaded = true
        }
        sizeItem(it)
        items.set(id, it)
      }
    })
    for (const id of Array.from(items.keys())) if (!seen.has(id)) items.delete(id)

    const ids = visibleKey ? visibleKey.split(",") : []
    const n = ids.length
    const ga = Math.PI * (3 - Math.sqrt(5))
    items.forEach((it) => (it.visible = false))
    ids.forEach((id, k) => {
      const it = items.get(id)
      if (!it) return
      const y = n < 2 ? 0 : 1 - ((k + 0.5) / n) * 2
      const r = Math.sqrt(1 - y * y)
      const th = k * ga
      it.t = [Math.cos(th) * r, y, Math.sin(th) * r]
      it.visible = true
    })
    items.forEach(showOrHide)
  }, [visibleKey, photos])

  // Motion, dragging and clicking. Runs once for the life of the component.
  useEffect(() => {
    const field = fieldRef.current
    const tip = tipRef.current
    const outline = outlineRef.current
    if (!field || !tip || !outline) return
    const outlineCanvas: HTMLCanvasElement = outline
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const items = itemsRef.current

    let M = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    let vyaw = reduce ? 0 : 0.001
    let vpitch = reduce ? 0 : 0.0006
    let dragging = false
    let moved = false
    let px = 0
    let py = 0
    let hoverId: string | null = null
    let frame = 0
    const t0 = performance.now()
    const cruise = reduce ? 0 : CRUISE

    const radius = () =>
      window.innerWidth < 700
        ? window.innerWidth * 0.85
        : Math.min(Math.max(window.innerWidth * 0.46, window.innerHeight * 0.6), 780)

    function turn(yaw: number, pitch: number) {
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
      M = mul([1, 0, 0, 0, cp, -sp, 0, sp, cp], mul([cy, 0, sy, 0, 1, 0, -sy, 0, cy], M))
      // keep it a clean rotation so it never drifts out of shape
      let a = [M[0], M[3], M[6]]
      let b = [M[1], M[4], M[7]]
      const na = Math.hypot(a[0], a[1], a[2])
      a = a.map((q) => q / na)
      const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
      b = b.map((q, i) => q - d * a[i])
      const nb = Math.hypot(b[0], b[1], b[2])
      b = b.map((q) => q / nb)
      const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
      M = [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]]
    }

    function photoAt(x: number, y: number) {
      const el = document.elementFromPoint(x, y)?.closest<HTMLDivElement>("[data-id]")
      return el && field?.contains(el) ? el : null
    }

    function onDown(e: PointerEvent) {
      dragging = true
      moved = false
      px = e.clientX
      py = e.clientY
      field?.setPointerCapture(e.pointerId)
      field?.classList.add("cursor-grabbing")
    }

    function onMove(e: PointerEvent) {
      if (tip) tip.style.transform = `translate(${e.clientX + 18}px, ${e.clientY + 14}px)`
      if (!dragging) {
        if (e.pointerType !== "mouse") return
        const el = photoAt(e.clientX, e.clientY)
        const id = el?.dataset.id ?? null
        if (id !== hoverId) {
          hoverId = id
          const p = photosRef.current.find((q) => q.id === id)
          if (tip) {
            tip.textContent = p?.title ?? ""
            tip.style.opacity = p?.title ? "1" : "0"
          }
        }
        return
      }
      const dx = e.clientX - px
      const dy = e.clientY - py
      px = e.clientX
      py = e.clientY
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true
      const k = 1 / radius()
      turn(dx * k, -dy * k)
      vyaw = vyaw * 0.5 + dx * k * 0.5
      vpitch = vpitch * 0.5 - dy * k * 0.5
    }

    function onUp(e: PointerEvent) {
      if (!dragging) return
      dragging = false
      field?.classList.remove("cursor-grabbing")
      if (!moved && e.type === "pointerup") {
        // a tap that just closed the viewer must not reopen the photo underneath it
        if (performance.now() - closedAtRef.current < 450) { moved = false; return }
        const el = photoAt(e.clientX, e.clientY)
        const p = photosRef.current.find((q) => q.id === el?.dataset.id)
        if (p && el) {
          hoverId = null
          if (tip) tip.style.opacity = "0"
          flyOpen(p, el)
        }
      }
      moved = false
    }

    // The clicked photo lifts out of the sphere and glides to where the viewer shows it.
    // It stays on top as a stand-in until the full-size photo has loaded, then fades away.
    function flyOpen(p: SpherePhoto, el: HTMLDivElement) {
      const from = el.getBoundingClientRect()
      onOpenRef.current(p)
      if (reduce) return
      const img = el.querySelector("img")
      if (!img) return
      const ratio = img.naturalWidth ? img.naturalWidth / img.naturalHeight : from.width / from.height
      const maxW = Math.min(window.innerWidth * 0.92, window.innerWidth - 32)
      const maxH = window.innerHeight * 0.9
      let w = maxW
      let h = w / ratio
      if (h > maxH) { h = maxH; w = h * ratio }
      const to = { left: (window.innerWidth - w) / 2, top: (window.innerHeight - h) / 2, width: w, height: h }
      const clone = makeClone(img.src)
      el.style.visibility = "hidden"
      const opening = { id: p.id, clone, el }
      openingRef.current = opening
      const stillMine = () => openingRef.current === opening
      let real: HTMLImageElement | null = null
      const hideReal = () => {
        real = document.querySelector<HTMLImageElement>("[data-lightbox-img]")
        if (real) real.style.opacity = "0"
      }
      requestAnimationFrame(() => requestAnimationFrame(hideReal))
      clone
        .animate([{ ...box(from), borderRadius: "6px" }, { ...box(to), borderRadius: "28px" }], {
          duration: 750, easing: "cubic-bezier(.16,1,.3,1)", fill: "forwards",
        })
        .finished.then(async () => {
          if (!stillMine()) return // the viewer was closed during the flight; the close took care of it
          el.style.visibility = ""
          // Wait until the original is ready, but stop at once if the viewer is closed or moves to another photo.
          const started = performance.now()
          while (stillMine() && activeIdRef.current === p.id && performance.now() - started < 8000) {
            const target = document.querySelector<HTMLImageElement>("[data-lightbox-img]")
            if (!target || (target.complete && target.naturalWidth > 0)) break
            await new Promise((r) => setTimeout(r, 80))
          }
          const target = document.querySelector<HTMLImageElement>("[data-lightbox-img]")
          if (target) target.style.opacity = ""
          if (!stillMine()) return
          openingRef.current = null
          clone.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: "forwards" }).finished.then(() => clone.remove())
        })
    }

    function onLeave() {
      hoverId = null
      if (tip) tip.style.opacity = "0"
    }

    function onWheel(e: WheelEvent) {
      e.preventDefault()
      vyaw -= e.deltaX * 0.00004
      vpitch += e.deltaY * 0.00004
    }

    function onResize() {
      items.forEach(sizeItem)
    }

    function tick(now: number) {
      const t = (now - t0) / 1000
      if (!dragging) {
        // after a flick, ease to cruising speed but keep the direction it was thrown in
        const sp = Math.hypot(vyaw, vpitch)
        if (sp > 1e-6) {
          const g = 1 + (cruise / sp - 1) * 0.02
          vyaw *= g
          vpitch *= g
        }
        const slow = pausedRef.current ? 0.1 : hoverId ? 0.15 : 1
        turn(vyaw * slow, vpitch * slow)
      }
      if (activeIdRef.current) {
        const real = document.querySelector<HTMLImageElement>("[data-lightbox-img]")
        if (real && real.style.opacity !== "0") {
          const r = real.getBoundingClientRect()
          if (r.width > 0) lastShownRef.current = { id: activeIdRef.current, rect: r }
        }
      }
      const R = radius()
      const P = R * 3.2
      const cx = window.innerWidth / 2
      const cy = window.innerHeight / 2
      drawOutline(outlineCanvas, M, R, P, cx, cy)
      items.forEach((it, id) => {
        for (let i = 0; i < 3; i++) it.v[i] += (it.t[i] - it.v[i]) * 0.05
        const nv = Math.hypot(it.v[0], it.v[1], it.v[2]) || 1
        const v = it.v.map((q) => q / nv)
        const oa = reduce ? 0 : t * it.ws
        const co = Math.cos(oa), so = Math.sin(oa), v0 = v[0]
        v[0] = v0 * co + v[2] * so
        v[2] = -v0 * so + v[2] * co
        const x = (M[0] * v[0] + M[1] * v[1] + M[2] * v[2]) * R
        const y = (M[3] * v[0] + M[4] * v[1] + M[5] * v[2]) * R
        const z = (M[6] * v[0] + M[7] * v[1] + M[8] * v[2]) * R
        const sc = P / (P - z)
        const c = z / R
        const bob = reduce ? 0 : Math.sin(t * 0.5 + it.phase) * 5
        const sx = cx + x * sc - it.w / 2
        const sy = cy + (y + bob) * sc - it.h / 2
        it.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`
        it.el.style.zIndex = String(Math.round(z + R * 2))
        it.el.style.filter =
          id === hoverId
            ? "none"
            : `brightness(${(0.32 + 0.68 * (c + 1) / 2).toFixed(2)}) saturate(${(0.45 + 0.55 * (c + 1) / 2).toFixed(2)})`
      })
      frame = requestAnimationFrame(tick)
    }

    field.addEventListener("pointerdown", onDown)
    field.addEventListener("pointermove", onMove)
    field.addEventListener("pointerup", onUp)
    field.addEventListener("pointercancel", onUp)
    field.addEventListener("pointerleave", onLeave)
    field.addEventListener("wheel", onWheel, { passive: false })
    window.addEventListener("resize", onResize)
    frame = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frame)
      field.removeEventListener("pointerdown", onDown)
      field.removeEventListener("pointermove", onMove)
      field.removeEventListener("pointerup", onUp)
      field.removeEventListener("pointercancel", onUp)
      field.removeEventListener("pointerleave", onLeave)
      field.removeEventListener("wheel", onWheel)
      window.removeEventListener("resize", onResize)
    }
  }, [])

  function onImageLoad(id: string, img: HTMLImageElement) {
    const it = itemsRef.current.get(id)
    if (!it || !img.naturalWidth) return
    it.ratio = img.naturalWidth / img.naturalHeight
    it.loaded = true
    sizeItem(it)
    showOrHide(it)
  }

  return (
    <div
      ref={fieldRef}
      className="fixed inset-0 z-0 cursor-grab touch-none select-none overflow-hidden bg-black"
      aria-label="Floating photos"
    >
      <canvas ref={outlineRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
      {photos.map((p) => (
        <div
          key={p.id}
          data-id={p.id}
          className="absolute left-0 top-0 cursor-pointer overflow-hidden rounded-md shadow-[0_14px_40px_rgba(0,0,0,0.55)] transition-opacity duration-700 will-change-transform"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={p.thumb_url || p.image_url}
            alt={p.title}
            draggable={false}
            decoding="async"
            onLoad={(e) => onImageLoad(p.id, e.currentTarget)}
            className="pointer-events-none block h-full w-full object-cover"
          />
        </div>
      ))}
      <div
        ref={tipRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[5000] whitespace-nowrap font-serif text-2xl italic text-white opacity-0 transition-opacity duration-300 [text-shadow:0_2px_12px_#000]"
      />
    </div>
  )
}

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
const CRUISE = 0.0021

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

// ---- The world underneath: an invented planet with dotted continents, a haze and dust ----

function seeded(s: number) {
  const v = Math.sin(s * 127.1 + 311.7) * 43758.5453
  return v - Math.floor(v)
}

// Made-up continents: a few waves running around the planet in different directions, added up.
const WAVES = Array.from({ length: 9 }, (_, i) => {
  const u = seeded(i * 3 + 1) * 2 - 1
  const t = seeded(i * 3 + 2) * 6.283
  const r = Math.sqrt(1 - u * u)
  const f = 1.6 + seeded(i * 3 + 3) * 2.8
  return [Math.cos(t) * r * f, u * f, Math.sin(t) * r * f, seeded(i + 50) * 6.283, 1 / (1 + i * 0.25)]
})

function landAt(x: number, y: number, z: number) {
  let s = 0
  let n = 0
  for (const w of WAVES) {
    s += Math.sin(w[0] * x + w[1] * y + w[2] * z + w[3]) * w[4]
    n += w[4]
  }
  return s / n
}

function makeLandDots(count: number) {
  const dots: number[][] = []
  const ga = Math.PI * (3 - Math.sqrt(5))
  for (let k = 0; k < count; k++) {
    const y = 1 - ((k + 0.5) / count) * 2
    const r = Math.sqrt(1 - y * y)
    const x = Math.cos(k * ga) * r
    const z = Math.sin(k * ga) * r
    const l = landAt(x, y, z)
    if (l > 0.08) dots.push([x, y, z, Math.min(1, (l - 0.08) * 4)])
  }
  return dots
}

function makeDust(count: number) {
  return Array.from({ length: count }, (_, k) => {
    const u = seeded(k + 300) * 2 - 1
    const t = seeded(k + 700) * 6.283
    const r = Math.sqrt(1 - u * u)
    return [Math.cos(t) * r, u, Math.sin(t) * r, 0.3 + seeded(k + 900) * 0.7]
  })
}

function drawWorld(
  canvas: HTMLCanvasElement, M: number[], dots: number[][], dust: number[][],
  R: number, P: number, cx: number, cy: number,
) {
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

  // dust: very far away, so it barely turns
  const far = Math.max(W, H) * 1.4
  for (const d of dust) {
    const x = M[0] * d[0] + M[1] * d[1] + M[2] * d[2]
    const y = M[3] * d[0] + M[4] * d[1] + M[5] * d[2]
    const z = M[6] * d[0] + M[7] * d[1] + M[8] * d[2]
    const sx = cx + x * far * 0.6 + d[0] * W * 0.5
    const sy = cy + y * far * 0.6 + d[1] * H * 0.5
    if (sx < 0 || sx > W || sy < 0 || sy > H) continue
    ctx.fillStyle = `rgba(255,255,255,${(0.05 + (0.1 * d[3] * (z + 1)) / 2).toFixed(3)})`
    ctx.fillRect(sx, sy, 1.2, 1.2)
  }

  // atmosphere: a soft haze hugging the edge of the planet
  const rp = R * 0.86
  const edge = (rp * P) / Math.sqrt(P * P - rp * rp)
  const glow = ctx.createRadialGradient(cx, cy, edge * 0.82, cx, cy, edge * 1.22)
  glow.addColorStop(0, "rgba(120,170,255,0)")
  glow.addColorStop(0.42, "rgba(130,180,255,0.10)")
  glow.addColorStop(0.55, "rgba(150,195,255,0.05)")
  glow.addColorStop(1, "rgba(120,170,255,0)")
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.arc(cx, cy, edge * 1.22, 0, 6.283)
  ctx.fill()

  // the faint body of the planet, so the dots sit on something
  const body = ctx.createRadialGradient(cx - edge * 0.35, cy - edge * 0.4, edge * 0.1, cx, cy, edge)
  body.addColorStop(0, "rgba(255,255,255,0.035)")
  body.addColorStop(1, "rgba(255,255,255,0.005)")
  ctx.fillStyle = body
  ctx.beginPath()
  ctx.arc(cx, cy, edge, 0, 6.283)
  ctx.fill()

  // land dots: bright on the near side, faint on the far side.
  // Grouped into a few brightness levels, each drawn in one go, which is much faster.
  const size = W < 700 ? 1.1 : 1.5
  const LEVELS = 8
  const paths = Array.from({ length: LEVELS }, () => new Path2D())
  for (const d of dots) {
    const x = (M[0] * d[0] + M[1] * d[1] + M[2] * d[2]) * rp
    const y = (M[3] * d[0] + M[4] * d[1] + M[5] * d[2]) * rp
    const z = (M[6] * d[0] + M[7] * d[1] + M[8] * d[2]) * rp
    const sc = P / (P - z)
    const f = (z / rp + 1) / 2
    const a = f > 0.5 ? (0.12 + 0.5 * (f - 0.5) * 2) * (0.55 + 0.45 * d[3]) : 0.03 + 0.09 * f * 2
    const s2 = size * sc * (f > 0.5 ? 1 : 0.8)
    paths[Math.min(LEVELS - 1, Math.floor((a / 0.62) * LEVELS))].rect(cx + x * sc - s2 / 2, cy + y * sc - s2 / 2, s2, s2)
  }
  for (let i = 0; i < LEVELS; i++) {
    ctx.fillStyle = `rgba(225,235,255,${(((i + 0.5) / LEVELS) * 0.62).toFixed(3)})`
    ctx.fill(paths[i])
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
  return window.innerWidth < 700 ? 100 : Math.min(190, window.innerWidth * 0.135)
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
  const worldRef = useRef<HTMLCanvasElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const itemsRef = useRef(new Map<string, Item>())
  const onOpenRef = useRef(onOpen)
  const pausedRef = useRef(paused)
  const photosRef = useRef(photos)
  const activeIdRef = useRef(activeId)
  const prevActiveRef = useRef<string | null>(null)
  const lastShownRef = useRef<{ id: string; rect: DOMRect } | null>(null)
  const closedAtRef = useRef(0)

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
    const last = lastShownRef.current
    lastShownRef.current = null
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
          ws: (rand(s + 21) - 0.45) * 0.18, phase: rand(s + 7) * 6.28, visible: false, loaded: false,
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
    const world = worldRef.current
    if (!field || !tip || !world) return
    const worldCanvas: HTMLCanvasElement = world
    const small = window.innerWidth < 700
    const landDots = makeLandDots(small ? 5500 : 9000)
    const dust = makeDust(140)
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const items = itemsRef.current

    let M = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    let vyaw = reduce ? 0 : 0.0017
    let vpitch = reduce ? 0 : 0.001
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
        ? window.innerWidth * 0.7
        : Math.min(Math.max(window.innerWidth * 0.38, window.innerHeight * 0.5), 640)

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
          el.style.visibility = ""
          const target = real ?? document.querySelector<HTMLImageElement>("[data-lightbox-img]")
          if (target) {
            if (!target.complete) {
              await new Promise<void>((resolve) => {
                target.addEventListener("load", () => resolve(), { once: true })
                target.addEventListener("error", () => resolve(), { once: true })
                setTimeout(resolve, 8000)
              })
            }
            target.style.opacity = ""
          }
          await clone.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: "forwards" }).finished
          clone.remove()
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
      drawWorld(worldCanvas, M, landDots, dust, R, P, cx, cy)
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
      <canvas ref={worldRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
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

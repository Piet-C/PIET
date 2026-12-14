"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Image from "next/image"
import { isCountryLabel } from "@/lib/countries"
import FloatingSphere from "@/FloatingSphere"
import { makeThumbnail, uploadThumbnail } from "@/lib/thumbs"

type PhotoRow = {
  id: string
  title: string
  image_url: string
  labels: string | null
  created_at: string
  thumb_url?: string | null
}

type PhotoWithMeta = PhotoRow & {
  width: number
  height: number
}

function parseLabels(labels: PhotoRow["labels"]): string[] {
  if (Array.isArray(labels)) {
    return labels.map((l) => String(l).trim().toLowerCase()).filter(Boolean)
  }
  if (typeof labels === "string" && labels.trim()) {
    try {
      const parsed = JSON.parse(labels)
      if (Array.isArray(parsed)) return parsed.map((l) => String(l).trim().toLowerCase()).filter(Boolean)
      return [labels.trim().toLowerCase()]
    } catch {
      return labels.split(",").map((l) => l.trim().toLowerCase()).filter(Boolean)
    }
  }
  return []
}

function titleFromFileName(fileName: string) {
  return fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim()
}

function shuffleArray<T>(items: T[]) {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

// Grid images only need to be ~1 cell wide. This tells next/image which size
// to actually download (it serves 2x for retina automatically, so it stays sharp).
const GRID_SIZES =
  "(min-width:1280px) 20vw, (min-width:1024px) 25vw, (min-width:640px) 33vw, 50vw"

export default function Home() {
  const [photos, setPhotos] = useState<PhotoWithMeta[]>([])
  const [selectedCountry, setSelectedCountry] = useState("")
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>([])
  const [selectedUploadLabels, setSelectedUploadLabels] = useState<string[]>([])
  const [activePhoto, setActivePhoto] = useState<PhotoRow | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [titleInput, setTitleInput] = useState("")
  const [labelInput, setLabelInput] = useState("")
  const [isUploading, setIsUploading] = useState(false)
  const [showOverlayInfo, setShowOverlayInfo] = useState(false)
  const [isTouchDevice, setIsTouchDevice] = useState(false)
  const [isAdminMode, setIsAdminMode] = useState(false)
  const [editingPhotoId, setEditingPhotoId] = useState<string | null>(null)
  const [editTitleInput, setEditTitleInput] = useState("")
  const [editLabelInput, setEditLabelInput] = useState("")
  const [isSavingEdit, setIsSavingEdit] = useState(false)
  const [isDeletingPhoto, setIsDeletingPhoto] = useState(false)
  const [isReplacing, setIsReplacing] = useState(false)
  const [statusMessage, setStatusMessage] = useState("")
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const [headerVisible, setHeaderVisible] = useState(true)
  const [headerFaded, setHeaderFaded] = useState(false)
  const [isShuffled, setIsShuffled] = useState(false)
  const [shuffleSeed, setShuffleSeed] = useState(0)
  const [isShuffleAnimating, setIsShuffleAnimating] = useState(false)
  const [showContact, setShowContact] = useState(false)
  const [view, setView] = useState<"sphere" | "grid">("grid")
  const [showFilters, setShowFilters] = useState(false)
  const [thumbJob, setThumbJob] = useState({ running: false, done: 0, failed: 0, total: 0, message: "" })
  const [contactName, setContactName] = useState("")
  const [contactEmail, setContactEmail] = useState("")
  const [contactMessage, setContactMessage] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [showSubscribe, setShowSubscribe] = useState(false)
  const [subscribeEmail, setSubscribeEmail] = useState("")
  const [subscribeStatus, setSubscribeStatus] = useState<"idle" | "loading" | "success" | "error">("idle")

  const overlayTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const statusTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchStartXRef = useRef<number | null>(null)
  const touchStartYRef = useRef<number | null>(null)
  const swipedRef = useRef(false)
  const lastScrollYRef = useRef(0)
  const replaceInputRef = useRef<HTMLInputElement | null>(null)

  const previewUrl = useMemo(() => {
    if (!selectedFile) return ""
    return URL.createObjectURL(selectedFile)
  }, [selectedFile])

  useEffect(() => {
    return () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }
  }, [previewUrl])

  useEffect(() => { void loadPhotos() }, [])

  useEffect(() => {
    setIsTouchDevice(window.matchMedia("(hover: none), (pointer: coarse)").matches)
    const params = new URLSearchParams(window.location.search)
    setIsAdminMode(params.get("admin") === "true")
  }, [])

  // Newsletter pop-up: shown a few seconds after arriving. If closed without subscribing it comes back
  // after 30 days; once someone has subscribed it never shows again. Not shown in admin mode.
  useEffect(() => {
    if (typeof window === "undefined") return
    if (new URLSearchParams(window.location.search).get("admin") === "true") return
    let state = ""
    try { state = localStorage.getItem("piet-newsletter") || "" } catch { state = "" }
    if (state === "subscribed") return
    const closedAt = Number(state.replace("closed:", "")) || 0
    if (Date.now() - closedAt < 30 * 24 * 3600 * 1000) return
    const t = setTimeout(() => {
      setShowSubscribe(true)
      try { localStorage.setItem("piet-newsletter", `closed:${Date.now()}`) } catch {}
    }, 2500)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Lock background scroll whenever a full-screen layer is open (fixes the
  // "page scrolls while I try to swipe" problem on mobile).
  useEffect(() => {
    const anyLayerOpen = !!activePhoto || showContact || showSubscribe
    document.body.style.overflow = anyLayerOpen ? "hidden" : ""
    return () => { document.body.style.overflow = "" }
  }, [activePhoto, showContact, showSubscribe])

  useEffect(() => {
    function handleScroll() {
      const currentY = window.scrollY
      const diff = currentY - lastScrollYRef.current
      if (currentY < 40) { setHeaderVisible(true); setHeaderFaded(false) }
      else if (diff > 8) { setHeaderVisible(false); setHeaderFaded(true) }
      else if (diff < -8) { setHeaderVisible(true); setHeaderFaded(currentY > 120) }
      lastScrollYRef.current = currentY
    }
    window.addEventListener("scroll", handleScroll, { passive: true })
    return () => window.removeEventListener("scroll", handleScroll)
  }, [])

  useEffect(() => {
    if (!activePhoto) return
    if (isTouchDevice) { setShowOverlayInfo(true) }
    else { setShowOverlayInfo(!!editingPhotoId) }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (editingPhotoId) { closeEditPanel(); return }
        setActivePhoto(null)
      }
      if (!editingPhotoId) {
        if (event.key === "ArrowRight") showNextPhoto()
        if (event.key === "ArrowLeft") showPreviousPhoto()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
      if (overlayTimeoutRef.current) clearTimeout(overlayTimeoutRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePhoto, isTouchDevice, editingPhotoId])

  useEffect(() => {
    return () => { if (statusTimeoutRef.current) clearTimeout(statusTimeoutRef.current) }
  }, [])

  useEffect(() => {
    if (!isShuffleAnimating) return
    const timeout = setTimeout(() => setIsShuffleAnimating(false), 520)
    return () => clearTimeout(timeout)
  }, [isShuffleAnimating])

  const allLabels = useMemo(() => {
    const values = photos.flatMap((p) => parseLabels(p.labels))
    return Array.from(new Set(values)).sort()
  }, [photos])

  const countryOptions = useMemo(
    () => allLabels.filter((l) => isCountryLabel(l)),
    [allLabels]
  )

  // Grid hover: the photo grows slowly out of its tile until the whole picture shows, not just the crop.
  const peekRef = useRef<HTMLImageElement>(null)
  const peekTimerRef = useRef<number | null>(null)
  const peekTileRef = useRef<HTMLElement | null>(null)

  function peekBox(r: { left: number; top: number; width: number; height: number }) {
    return { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }
  }

  function showTileImage(tile: HTMLElement | null) {
    const img = tile?.querySelector("img")
    if (img) img.style.opacity = ""
  }

  function hidePeekNow() {
    if (peekTimerRef.current) window.clearTimeout(peekTimerRef.current)
    showTileImage(peekTileRef.current)
    peekTileRef.current = null
    const peek = peekRef.current
    if (!peek) return
    peek.getAnimations().forEach((a) => a.cancel())
    peek.style.display = "none"
  }

  function startPeek(tile: HTMLElement) {
    if (isTouchDevice || isShuffleAnimating) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const img = tile.querySelector("img")
    const peek = peekRef.current
    if (!img || !peek || !img.naturalWidth) return
    if (peekTimerRef.current) window.clearTimeout(peekTimerRef.current)
    if (peekTileRef.current && peekTileRef.current !== tile) showTileImage(peekTileRef.current)
    peekTileRef.current = tile
    peekTimerRef.current = window.setTimeout(() => {
      if (peekTileRef.current !== tile) return
      const r = tile.getBoundingClientRect()
      const ratio = img.naturalWidth / img.naturalHeight
      // In the photo's own shape, at least big enough to cover the whole tile (plus a little),
      // and at least 1.6 times the tile's area, but never larger than the screen.
      const cover = Math.max(r.width / ratio, r.height) * 1.08
      let h = Math.max(cover, Math.sqrt((r.width * r.height * 1.6) / ratio))
      let w = h * ratio
      const k = Math.min(1, (window.innerWidth * 0.9) / w, (window.innerHeight * 0.85) / h)
      w *= k
      h *= k
      const left = Math.min(Math.max(r.left + r.width / 2 - w / 2, 12), window.innerWidth - w - 12)
      const top = Math.min(Math.max(r.top + r.height / 2 - h / 2, 12), window.innerHeight - h - 12)
      peek.src = img.currentSrc || img.src
      peek.alt = img.alt
      peek.getAnimations().forEach((a) => a.cancel())
      peek.style.display = "block"
      img.style.opacity = "0" // hide the cropped thumbnail underneath, so nothing sticks out
      peek.animate(
        [{ ...peekBox(r), borderRadius: "14px" }, { ...peekBox({ left, top, width: w, height: h }), borderRadius: "10px" }],
        { duration: 900, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" },
      )
    }, 150)
  }

  function endPeek() {
    if (peekTimerRef.current) window.clearTimeout(peekTimerRef.current)
    const tile = peekTileRef.current
    peekTileRef.current = null
    const peek = peekRef.current
    if (!peek || !tile || peek.style.display !== "block") { if (peek) peek.style.display = "none"; showTileImage(tile); return }
    const now = peek.getBoundingClientRect()
    peek.getAnimations().forEach((a) => a.cancel())
    peek
      .animate([{ ...peekBox(now) }, { ...peekBox(tile.getBoundingClientRect()), borderRadius: "14px" }], {
        duration: 420, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards",
      })
      .finished.then(() => {
        showTileImage(tile)
        if (!peekTileRef.current) peek.style.display = "none"
      })
      .catch(() => showTileImage(tile))
  }

  // Scrolling moves the tiles, so an enlarged photo would end up in the wrong place: put it away.
  useEffect(() => {
    const onScroll = () => { if (peekTileRef.current || peekRef.current?.style.display === "block") hidePeekNow() }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // How many photos carry each label, shown next to every filter choice.
  const labelCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const p of photos) for (const l of new Set(parseLabels(p.labels))) counts[l] = (counts[l] ?? 0) + 1
    return counts
  }, [photos])

  const subjectOptions = useMemo(
    () => allLabels.filter((l) => !isCountryLabel(l)),
    [allLabels]
  )

  const orderedPhotos = useMemo(() => {
    if (!isShuffled) return photos
    const keyed = photos.map((p) => ({ ...p, _key: `${p.id}-${shuffleSeed}` }))
    return shuffleArray(keyed).map(({ _key, ...p }) => p)
  }, [photos, isShuffled, shuffleSeed])

  const activeFilterLabels = [selectedCountry, ...selectedSubjects].filter(Boolean)

  const filteredPhotos = orderedPhotos.filter((photo) => {
    const photoLabels = parseLabels(photo.labels)
    const matchesCountry = !selectedCountry || photoLabels.includes(selectedCountry)
    const matchesSubjects = selectedSubjects.every((l) => photoLabels.includes(l))
    return matchesCountry && matchesSubjects
  })

  // Load the next and previous full-size photos in the background, so stepping through is instant.
  useEffect(() => {
    if (!activePhoto) return
    const i = filteredPhotos.findIndex((p) => p.id === activePhoto.id)
    if (i === -1 || filteredPhotos.length < 2) return
    for (const step of [1, -1, 2]) {
      const p = filteredPhotos[(i + step + filteredPhotos.length) % filteredPhotos.length]
      if (p && p.id !== activePhoto.id) { const img = new window.Image(); img.src = p.image_url }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePhoto?.id, filteredPhotos.length])

  function showStatus(message: string) {
    setStatusMessage(message)
    if (statusTimeoutRef.current) clearTimeout(statusTimeoutRef.current)
    statusTimeoutRef.current = setTimeout(() => setStatusMessage(""), 2200)
  }

  async function loadPhotos() {
    try {
      const res = await fetch("/api/photos")
      const rows: PhotoRow[] = await res.json()
      const withMeta: PhotoWithMeta[] = rows.map((photo, index) => ({
        ...photo,
        width: index % 5 === 0 ? 1600 : index % 3 === 0 ? 900 : 1200,
        height: index % 4 === 0 ? 1600 : 900,
      }))
      setPhotos(withMeta)
      return withMeta
    } catch {
      showStatus("Could not load photos")
      return []
    }
  }

  function toggleUploadLabel(label: string) {
    setSelectedUploadLabels((cur) => cur.includes(label) ? cur.filter((i) => i !== label) : [...cur, label])
  }

  function toggleSubject(label: string) {
    setSelectedSubjects((cur) => cur.includes(label) ? cur.filter((i) => i !== label) : [...cur, label])
  }

  function clearFilters() {
    setSelectedCountry("")
    setSelectedSubjects([])
  }

  function toggleShuffle() {
    setIsShuffleAnimating(true)
    window.setTimeout(() => { setShuffleSeed(Date.now()); setIsShuffled((cur) => !cur) }, 110)
  }

  function revealOverlayInfo() {
    setShowOverlayInfo(true)
    if (isTouchDevice || editingPhotoId) return
    if (overlayTimeoutRef.current) clearTimeout(overlayTimeoutRef.current)
    overlayTimeoutRef.current = setTimeout(() => setShowOverlayInfo(false), 1200)
  }

  function hideOverlayInfoSoon() {
    if (isTouchDevice || editingPhotoId) return
    if (overlayTimeoutRef.current) clearTimeout(overlayTimeoutRef.current)
    overlayTimeoutRef.current = setTimeout(() => setShowOverlayInfo(false), 650)
  }

  function currentPhotoIndex() {
    if (!activePhoto) return -1
    return filteredPhotos.findIndex((p) => p.id === activePhoto.id)
  }

  function showNextPhoto() {
    if (!activePhoto || filteredPhotos.length < 2) return
    const i = currentPhotoIndex()
    if (i === -1) return
    setActivePhoto(filteredPhotos[(i + 1) % filteredPhotos.length])
    closeEditPanel()
  }

  function showPreviousPhoto() {
    if (!activePhoto || filteredPhotos.length < 2) return
    const i = currentPhotoIndex()
    if (i === -1) return
    setActivePhoto(filteredPhotos[(i - 1 + filteredPhotos.length) % filteredPhotos.length])
    closeEditPanel()
  }

  function selectFile(file: File | null) {
    if (!file) return
    setSelectedFile(file)
    setTitleInput((cur) => cur || titleFromFileName(file.name))
    setIsDraggingFile(false)
  }

  async function submitUpload() {
    if (!selectedFile) { alert("Please choose a photo first"); return }
    setIsUploading(true)
    try {
      const res = await fetch("/api/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: selectedFile.name, contentType: selectedFile.type }),
      })
      const { signedUrl, publicUrl } = await res.json()

      const uploadRes = await fetch(signedUrl, {
        method: "PUT",
        headers: { "Content-Type": selectedFile.type },
        body: selectedFile,
      })
      if (!uploadRes.ok) {
        const text = await uploadRes.text()
        alert("R2 upload failed: " + uploadRes.status + " " + text)
        setIsUploading(false)
        return
      }

      // Make a smaller copy for the sphere and grid. If that fails, the photo still uploads.
      let thumbUrl: string | null = null
      try { thumbUrl = await uploadThumbnail(await makeThumbnail(selectedFile), selectedFile.name) } catch { thumbUrl = null }

      const typedLabels = labelInput.split(",").map((l) => l.trim().toLowerCase()).filter(Boolean)
      const labels = JSON.stringify(Array.from(new Set([...selectedUploadLabels, ...typedLabels])))

      await fetch("/api/photos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: titleInput.trim() || titleFromFileName(selectedFile.name),
          image_url: publicUrl,
          thumb_url: thumbUrl,
          labels,
        }),
      })

      setLabelInput("")
      setSelectedUploadLabels([])
      setSelectedFile(null)
      setTitleInput("")
      await loadPhotos()
      showStatus("Photo uploaded")
    } catch {
      alert("Upload failed, please try again")
    } finally {
      setIsUploading(false)
    }
  }

  async function replaceActivePhoto(file: File | null) {
    if (!file || !activePhoto) return
    setIsReplacing(true)
    try {
      const res = await fetch("/api/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: file.name, contentType: file.type }),
      })
      const { signedUrl, publicUrl } = await res.json()

      const uploadRes = await fetch(signedUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      })
      if (!uploadRes.ok) {
        alert("Upload failed: " + uploadRes.status)
        setIsReplacing(false)
        return
      }

      let thumbUrl: string | null = null
      try { thumbUrl = await uploadThumbnail(await makeThumbnail(file), file.name) } catch { thumbUrl = null }

      await fetch(`/api/photos/${activePhoto.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_url: publicUrl, thumb_url: thumbUrl }),
      })

      const rows = await loadPhotos()
      const refreshed = rows.find((p) => p.id === activePhoto.id) ?? null
      if (refreshed) setActivePhoto(refreshed)
      showStatus("Photo replaced")
    } catch {
      alert("Replace failed, please try again")
    } finally {
      setIsReplacing(false)
      if (replaceInputRef.current) replaceInputRef.current.value = ""
    }
  }

  // Admin tool: makes thumbnails for every photo that does not have one yet, one by one, in this browser.
  async function makeMissingThumbnails() {
    const todo = photos.filter((p) => !p.thumb_url)
    if (todo.length === 0) { setThumbJob({ running: false, done: 0, failed: 0, total: 0, message: "Every photo already has a thumbnail." }); return }
    let done = 0
    let failed = 0
    let firstError = ""
    setThumbJob({ running: true, done, failed, total: todo.length, message: "" })
    for (const p of todo) {
      try {
        const blob = await makeThumbnail(p.image_url)
        const url = await uploadThumbnail(blob, p.image_url.split("/").pop() || p.id)
        const saved = await fetch(`/api/photos/${p.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ thumb_url: url }),
        })
        if (!saved.ok) throw new Error(`Saving failed (${saved.status})`)
        done++
      } catch (e) {
        failed++
        const msg = (e as Error)?.message || String(e)
        if (msg === "CORS") {
          // R2 is not letting the browser read the originals yet: no point trying the rest.
          setThumbJob({ running: false, done, failed, total: todo.length, message: "CORS" })
          await loadPhotos()
          return
        }
        if (!firstError) firstError = `${p.title || p.id}: ${msg}`
      }
      setThumbJob({ running: true, done, failed, total: todo.length, message: "" })
    }
    await loadPhotos()
    setThumbJob({
      running: false, done, failed, total: todo.length,
      message: failed === 0 ? `Done: ${done} thumbnails made.` : `${done} made, ${failed} failed. First problem: ${firstError}`,
    })
  }

  async function submitContact() {
    if (!contactMessage.trim()) { alert("Please write a message"); return }
    const email = contactEmail.trim()
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      alert("Please check your email address. It looks incomplete, for example name@example.com")
      return
    }
    setIsSending(true)
    try {
      const response = await fetch("https://formspree.io/f/mgonzopr", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ name: contactName.trim(), email: contactEmail.trim(), message: contactMessage.trim() }),
      })
      if (!response.ok) {
        // Show Formspree's own reason (for example a refused email address) when it gives one.
        let reason = ""
        try {
          const data = await response.json()
          reason = (data?.errors ?? []).map((e: { message?: string }) => e.message).filter(Boolean).join(" ")
        } catch { reason = "" }
        alert(reason ? `Message could not be sent: ${reason}` : "Message could not be sent. Please try again later.")
        return
      }
      setContactName(""); setContactEmail(""); setContactMessage("")
      setShowContact(false)
      showStatus("Message sent")
    } catch {
      alert("Message could not be sent")
    } finally {
      setIsSending(false)
    }
  }

  async function submitSubscribe() {
    const email = subscribeEmail.trim()
    if (!email.includes("@") || !email.includes(".")) { setSubscribeStatus("error"); return }
    setSubscribeStatus("loading")
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      })
      setSubscribeStatus(res.ok ? "success" : "error")
      if (res.ok) { try { localStorage.setItem("piet-newsletter", "subscribed") } catch {} }
    } catch {
      setSubscribeStatus("error")
    }
  }

  function openSubscribe() {
    setSubscribeStatus("idle")
    setShowSubscribe(true)
  }

  function openEditPanel(photo: PhotoRow) {
    setEditingPhotoId(photo.id)
    setEditTitleInput(photo.title || "")
    setEditLabelInput(parseLabels(photo.labels).join(", "))
    setShowOverlayInfo(true)
    if (overlayTimeoutRef.current) clearTimeout(overlayTimeoutRef.current)
  }

  function closeEditPanel() {
    setEditingPhotoId(null)
    setEditTitleInput("")
    setEditLabelInput("")
    setIsSavingEdit(false)
  }

  async function savePhotoEdits() {
    if (!activePhoto || !editingPhotoId) return
    setIsSavingEdit(true)
    try {
      const cleanedLabels = JSON.stringify(Array.from(new Set(
        editLabelInput.split(",").map((l) => l.trim().toLowerCase()).filter(Boolean)
      )))
      await fetch(`/api/photos/${editingPhotoId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: editTitleInput.trim() || activePhoto.title, labels: cleanedLabels }),
      })
      const rows = await loadPhotos()
      const refreshed = rows.find((p) => p.id === editingPhotoId) ?? null
      if (refreshed) setActivePhoto(refreshed)
      closeEditPanel()
      showStatus("Changes saved")
    } catch {
      alert("Could not save changes")
    } finally {
      setIsSavingEdit(false)
    }
  }

  async function deleteActivePhoto() {
    if (!activePhoto) return
    const confirmed = window.confirm("Delete this photo?")
    if (!confirmed) return
    setIsDeletingPhoto(true)
    try {
      await fetch(`/api/photos/${activePhoto.id}`, { method: "DELETE" })
      await loadPhotos()
      closeEditPanel()
      setActivePhoto(null)
      showStatus("Photo deleted")
    } catch {
      alert("Could not delete photo")
    } finally {
      setIsDeletingPhoto(false)
    }
  }

  // One place to decide, on touch, whether a gesture was a swipe or a tap.
  function handleOverlayTouchStart(e: React.TouchEvent) {
    touchStartXRef.current = e.touches[0]?.clientX ?? null
    touchStartYRef.current = e.touches[0]?.clientY ?? null
    swipedRef.current = false
  }

  function handleOverlayTouchEnd(e: React.TouchEvent) {
    if (editingPhotoId) return
    const startX = touchStartXRef.current
    const startY = touchStartYRef.current
    const endX = e.changedTouches[0]?.clientX ?? null
    const endY = e.changedTouches[0]?.clientY ?? null
    touchStartXRef.current = null
    touchStartYRef.current = null
    if (startX === null || endX === null || startY === null || endY === null) return
    const dx = endX - startX
    const dy = endY - startY
    // Horizontal swipe: navigate. Must be clearly sideways, not a scroll.
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      swipedRef.current = true
      if (dx < 0) showNextPhoto()
      else showPreviousPhoto()
    }
  }

  return (
    <main className="min-h-screen bg-black text-white">
      <div className={`fixed inset-x-0 top-0 z-30 border-b border-white/10 backdrop-blur-2xl transition-all duration-500 ${headerVisible || showFilters ? "translate-y-0 opacity-100" : "-translate-y-full opacity-0"} ${headerFaded && !showFilters ? "bg-black/65" : "bg-black/80"}`}>
        <div className="px-3 py-2 sm:px-4 lg:px-6">
          {/* Top row: name, the Filter button, then the other links. */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <h1 className="shrink-0 whitespace-nowrap text-base font-medium tracking-[0.18em] text-white md:text-lg md:tracking-[0.24em]">PIET WORLD</h1>
            <button type="button" onClick={() => setShowFilters((cur) => !cur)} aria-expanded={showFilters}
              className={`flex min-h-9 shrink-0 items-center gap-2 rounded-full border px-4 text-sm transition ${showFilters || activeFilterLabels.length > 0 ? "border-white/60 text-white" : "border-white/25 text-white/80 hover:border-white/60 hover:text-white"}`}>
              <span>Filter</span>
              {activeFilterLabels.length > 0 && (
                <span className="max-w-[44vw] truncate capitalize text-white/70 md:max-w-[340px]">· {activeFilterLabels.join(", ")}</span>
              )}
              <span aria-hidden="true" className={`text-xs transition ${showFilters ? "rotate-180" : ""}`}>&#9662;</span>
            </button>
            <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-1">
              <button onClick={() => setView((cur) => cur === "sphere" ? "grid" : "sphere")} className="text-[10px] uppercase tracking-[0.24em] text-white/65 transition hover:text-white">{view === "sphere" ? "Grid" : "World"}</button>
              <button onClick={toggleShuffle} className={`text-[10px] uppercase tracking-[0.24em] transition ${isShuffled ? "text-white" : "text-white/65 hover:text-white"}`}>Shuffle</button>
              <button onClick={openSubscribe} className="text-[10px] uppercase tracking-[0.24em] text-white/65 transition hover:text-white">Subscribe</button>
              <button onClick={() => setShowContact(true)} className="text-[10px] uppercase tracking-[0.24em] text-white/65 transition hover:text-white">Contact</button>
            </div>
          </div>

          {/* The filter panel: every country and subject, all visible, wrapping onto as many lines as needed. */}
          {showFilters && (
            <div className="mt-3 max-h-[70vh] overflow-y-auto border-t border-white/10 pb-2 pt-4">
              <div className="mb-2 text-[10px] uppercase tracking-[0.28em] text-white/55">Country</div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setSelectedCountry("")} className={`min-h-9 rounded-full border px-3.5 text-sm transition ${selectedCountry === "" ? "border-white bg-white text-black" : "border-white/25 text-white/85 hover:border-white/60"}`}>All</button>
                {countryOptions.map((label) => (
                  <button key={label} type="button" onClick={() => setSelectedCountry((cur) => cur === label ? "" : label)}
                    className={`min-h-9 rounded-full border px-3.5 text-sm capitalize transition ${selectedCountry === label ? "border-white bg-white text-black" : "border-white/25 text-white/85 hover:border-white/60"}`}>
                    {label} <span className={selectedCountry === label ? "text-black/50" : "text-white/40"}>{labelCounts[label] ?? 0}</span>
                  </button>
                ))}
              </div>
              <div className="mb-2 mt-5 text-[10px] uppercase tracking-[0.28em] text-white/55">Subject</div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setSelectedSubjects([])} className={`min-h-9 rounded-full border px-3.5 text-sm transition ${selectedSubjects.length === 0 ? "border-white bg-white text-black" : "border-white/25 text-white/85 hover:border-white/60"}`}>All</button>
                {subjectOptions.map((label) => (
                  <button key={label} type="button" onClick={() => toggleSubject(label)}
                    className={`min-h-9 rounded-full border px-3.5 text-sm capitalize transition ${selectedSubjects.includes(label) ? "border-white bg-white text-black" : "border-white/25 text-white/85 hover:border-white/60"}`}>
                    {label} <span className={selectedSubjects.includes(label) ? "text-black/50" : "text-white/40"}>{labelCounts[label] ?? 0}</span>
                  </button>
                ))}
              </div>
              <div className="mt-5 flex items-center gap-3">
                <span className="text-sm text-white/60">{filteredPhotos.length} {filteredPhotos.length === 1 ? "photo" : "photos"}</span>
                <button type="button" onClick={clearFilters} disabled={activeFilterLabels.length === 0}
                  className="ml-auto min-h-9 rounded-full border border-white/25 px-4 text-sm text-white/85 transition hover:border-white/60 disabled:opacity-40">Clear</button>
                <button type="button" onClick={() => setShowFilters(false)} className="min-h-9 rounded-full bg-white px-5 text-sm text-black">Done</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {statusMessage && (
        <div className="fixed bottom-4 left-1/2 z-[70] -translate-x-1/2 rounded-full border border-white/10 bg-black/70 px-4 py-2 text-sm text-white backdrop-blur-xl">{statusMessage}</div>
      )}

      <div className="px-2 pt-20 pb-3 sm:px-3 lg:px-4">
        {isAdminMode && (
          <div className="mb-8 max-w-5xl rounded-3xl border border-white/10 bg-white/5 p-4 backdrop-blur-sm sm:p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] uppercase tracking-[0.3em] text-white/35">Admin mode</p>
                <p className="mt-1 text-sm text-white/65">Drag a photo into the upload area or choose one manually.</p>
              </div>
            </div>
            <div className="mb-4 rounded-2xl border border-white/10 bg-black/30 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-white/75">
                  Thumbnails: {photos.filter((p) => p.thumb_url).length} of {photos.length} photos have one.
                </p>
                <button type="button" onClick={makeMissingThumbnails} disabled={thumbJob.running}
                  className="rounded-full bg-white px-4 py-1.5 text-sm text-black disabled:opacity-50">
                  {thumbJob.running ? `Working… ${thumbJob.done + thumbJob.failed} / ${thumbJob.total}` : "Make missing thumbnails"}
                </button>
              </div>
              {thumbJob.running && <p className="mt-2 text-xs text-white/50">Keep this tab open until it finishes.</p>}
              {thumbJob.message === "CORS" ? (
                <p className="mt-2 text-sm text-amber-200/90">
                  R2 is not allowing this browser to read the original photos yet. In Cloudflare, open R2, your bucket, Settings, CORS policy, and allow GET from https://piet.world. Then press the button again.
                </p>
              ) : thumbJob.message ? (
                <p className="mt-2 text-sm text-white/70">{thumbJob.message}</p>
              ) : null}
            </div>
            <div className="grid gap-4 md:grid-cols-[1.15fr_1fr]">
              <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
                <label className="mb-3 block text-sm text-white/70">1. Choose a photo</label>
                <div
                  onDragOver={(e) => { e.preventDefault(); setIsDraggingFile(true) }}
                  onDragEnter={(e) => { e.preventDefault(); setIsDraggingFile(true) }}
                  onDragLeave={(e) => { e.preventDefault(); setIsDraggingFile(false) }}
                  onDrop={(e) => { e.preventDefault(); selectFile(e.dataTransfer.files?.[0] ?? null) }}
                  className={`relative flex aspect-[4/5] items-center justify-center overflow-hidden rounded-2xl border transition ${isDraggingFile ? "border-white/60 bg-white/10" : "border-white/10 bg-black/40"}`}
                >
                  {previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previewUrl} alt="Preview" className="h-full w-full object-cover" />
                  ) : (
                    <div className="px-6 text-center">
                      <p className="text-base text-white/80">Drag and drop a photo here</p>
                      <p className="mt-2 text-sm text-white/40">or use the file picker below</p>
                    </div>
                  )}
                </div>
                <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <input type="file" accept="image/*" onChange={(e) => selectFile(e.target.files?.[0] ?? null)} className="text-sm text-white" />
                  {selectedFile ? <div className="text-sm text-white/75">{selectedFile.name}</div> : null}
                </div>
              </div>
              <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-black/30 p-4">
                <label className="text-sm text-white/70">2. Add a title</label>
                <input type="text" placeholder="Give this photo a title" value={titleInput} onChange={(e) => setTitleInput(e.target.value)} className="rounded-xl border border-white/20 bg-black px-3 py-2 text-white outline-none" />
                <label className="text-sm text-white/70">3. Choose existing labels</label>
                {allLabels.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {allLabels.map((label) => (
                      <button key={label} type="button" onClick={() => toggleUploadLabel(label)} className={selectedUploadLabels.includes(label) ? "rounded-full bg-white px-4 py-1.5 text-sm capitalize text-black" : "rounded-full border border-white/30 px-4 py-1.5 text-sm capitalize text-white"}>{label}</button>
                    ))}
                  </div>
                ) : (
                  <div className="text-sm text-white/45">No labels yet</div>
                )}
                <label className="text-sm text-white/70">4. Add new labels</label>
                <input type="text" placeholder="Add new labels, separated by commas" value={labelInput} onChange={(e) => setLabelInput(e.target.value)} className="rounded-xl border border-white/20 bg-black px-3 py-2 text-white outline-none" />
                {(selectedUploadLabels.length > 0 || labelInput.trim()) && (
                  <div className="text-sm text-white/65">
                    Existing labels: {selectedUploadLabels.join(", ") || "none"}
                    {labelInput.trim() ? ` | New labels: ${labelInput}` : ""}
                  </div>
                )}
                <div className="mt-2 flex items-center gap-3">
                  <button type="button" onClick={submitUpload} disabled={isUploading || !selectedFile} className="rounded-full bg-white px-5 py-2 text-black disabled:cursor-not-allowed disabled:opacity-50">
                    {isUploading ? "Uploading..." : "Submit photo"}
                  </button>
                  {selectedFile && (
                    <button type="button" onClick={() => { setSelectedFile(null); setTitleInput(""); setLabelInput(""); setSelectedUploadLabels([]); setIsDraggingFile(false) }} className="rounded-full border border-white/30 px-5 py-2 text-white">Reset</button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {view === "sphere" && !isAdminMode ? (
          <FloatingSphere
            photos={photos}
            visible={filteredPhotos}
            paused={!!activePhoto}
            activeId={activePhoto?.id ?? null}
            onOpen={(p) => {
              const photo = photos.find((x) => x.id === p.id)
              if (photo) { setActivePhoto(photo); closeEditPanel() }
            }}
          />
        ) : (
        <div className="grid auto-rows-[8px] grid-cols-2 gap-[8px] sm:gap-[10px] sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 [grid-auto-flow:dense]">
          {filteredPhotos.map((photo, index) => {
            const ratio = photo.width / photo.height
            const isMobileHero = isTouchDevice && (index === 0 || (index > 0 && ratio >= 1.2 && index % 7 === 0))
            const isMobileWide = isTouchDevice && !isMobileHero && ratio >= 1.35
            const isMobileTall = isTouchDevice && !isMobileHero && ratio <= 0.82
            const isDesktopWide = !isTouchDevice && ratio >= 1.45
            const isDesktopTall = !isTouchDevice && ratio <= 0.8
            const colSpanClass = isMobileHero ? "col-span-2" : isDesktopWide ? "sm:col-span-2" : "col-span-1"
            const rowSpan = isTouchDevice ? (isMobileHero ? 34 : isMobileTall ? 28 : isMobileWide ? 16 : 20) : (isDesktopWide ? 28 : isDesktopTall ? 40 : 24)
            const roundingClass = isMobileHero || isDesktopWide || isDesktopTall || isMobileTall ? "rounded-[20px]" : "rounded-[14px]"
            return (
              <div key={photo.id} onMouseEnter={(e) => startPeek(e.currentTarget)} onMouseLeave={endPeek}
                className={`relative overflow-hidden bg-black transition-all duration-500 ease-out ${roundingClass} ${colSpanClass} ${isShuffleAnimating ? "opacity-45" : "opacity-100"}`}
                style={{ gridRow: `span ${rowSpan} / span ${rowSpan}`, transform: isShuffleAnimating ? `translateY(${((index % 5) - 2) * 10}px) scale(0.96)` : "translateY(0px) scale(1)", transitionDelay: isShuffleAnimating ? `${(index % 8) * 18}ms` : "0ms" }}>
                <button type="button" onClick={() => { hidePeekNow(); setActivePhoto(photo); closeEditPanel() }} className="block h-full w-full overflow-hidden bg-black text-left">
                  <div className="h-full w-full bg-black/80 p-[2px] sm:p-[3px]">
                    <div className={`relative h-full w-full overflow-hidden ${roundingClass}`}>
                      <Image
                        src={photo.thumb_url || photo.image_url}
                        alt={photo.title}
                        fill
                        sizes={GRID_SIZES}
                        className="object-cover"
                        priority={index < 4}
                        loading={index < 4 ? undefined : "lazy"}
                      />
                    </div>
                  </div>
                </button>
              </div>
            )
          })}
        </div>
        )}
        {/* The enlarged hover copy of a grid photo. It lets the mouse pass through to the grid. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={peekRef} alt="" aria-hidden="true"
          className="pointer-events-none fixed z-20 hidden object-cover shadow-[0_30px_80px_rgba(0,0,0,0.75)]" />
      </div>

      {activePhoto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/92 p-4"
          onMouseMove={revealOverlayInfo}
          onClick={() => { closeEditPanel(); setActivePhoto(null) }}>
          <div className="group relative inline-flex max-h-[95vh] max-w-[92vw] items-center justify-center"
            onClick={(e) => {
              e.stopPropagation()
              // A finished swipe should not also count as a tap-toggle.
              if (swipedRef.current) { swipedRef.current = false; return }
              if (isTouchDevice && !editingPhotoId) setShowOverlayInfo((cur) => !cur)
            }}
            onTouchStart={(e) => { if (isTouchDevice) handleOverlayTouchStart(e) }}
            onTouchEnd={(e) => { if (isTouchDevice) handleOverlayTouchEnd(e) }}
          >
            <button type="button" aria-label="Close" onClick={(e) => { e.stopPropagation(); closeEditPanel(); setActivePhoto(null) }}
              className="fixed right-3 top-3 z-[60] flex h-11 min-w-11 items-center justify-center rounded-full border border-white/20 bg-black/50 px-4 text-sm text-white backdrop-blur-md transition hover:bg-black/75">
              Close
            </button>
            {filteredPhotos.length > 1 && !isTouchDevice && !editingPhotoId && (
              <>
                <button type="button" aria-label="Previous photo" onClick={(e) => { e.stopPropagation(); showPreviousPhoto() }} className="fixed left-0 top-1/2 z-[60] flex h-40 w-24 -translate-y-1/2 items-center justify-start pl-5 text-white/70 transition hover:text-white">
                  <span className="rounded-full border border-white/20 bg-black/50 px-4 py-3 text-base backdrop-blur-md">&larr;</span>
                </button>
                <button type="button" aria-label="Next photo" onClick={(e) => { e.stopPropagation(); showNextPhoto() }} className="fixed right-0 top-1/2 z-[60] flex h-40 w-24 -translate-y-1/2 items-center justify-end pr-5 text-white/70 transition hover:text-white">
                  <span className="rounded-full border border-white/20 bg-black/50 px-4 py-3 text-base backdrop-blur-md">&rarr;</span>
                </button>
              </>
            )}
            {/* Full-resolution original here — quality is untouched for the opened photo. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img data-lightbox-img src={activePhoto.image_url} alt={activePhoto.title} className="max-h-[90vh] w-auto max-w-full select-none rounded-[28px] object-contain shadow-2xl" draggable={false} />
            <div className={`absolute inset-x-0 bottom-0 p-3 transition duration-300 sm:p-6 ${showOverlayInfo || !!editingPhotoId ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-3 opacity-0"}`}>
              <div className="mx-auto max-w-md rounded-[16px] border border-white/10 bg-black/30 p-2.5 shadow-2xl backdrop-blur-xl"
                onClick={(e) => e.stopPropagation()}
                onMouseEnter={() => { setShowOverlayInfo(true); if (overlayTimeoutRef.current) clearTimeout(overlayTimeoutRef.current) }}
                onMouseLeave={hideOverlayInfoSoon}
                onTouchStart={(e) => e.stopPropagation()}
                onTouchEnd={(e) => e.stopPropagation()}>
                {isAdminMode && editingPhotoId === activePhoto.id ? (
                  <div className="space-y-4">
                    <div>
                      <label className="mb-2 block text-sm text-white/65">Title</label>
                      <input type="text" value={editTitleInput} onChange={(e) => setEditTitleInput(e.target.value)} className="w-full rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-white outline-none" />
                    </div>
                    <div>
                      <label className="mb-2 block text-sm text-white/65">Labels</label>
                      <input type="text" value={editLabelInput} onChange={(e) => setEditLabelInput(e.target.value)} placeholder="separate labels with commas" className="w-full rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-white outline-none" />
                    </div>
                    <div>
                      <label className="mb-2 block text-sm text-white/65">Add existing labels</label>
                      <div className="flex flex-wrap gap-2">
                        {allLabels.filter((label) => {
                          const current = Array.from(new Set(editLabelInput.split(",").map((i) => i.trim().toLowerCase()).filter(Boolean)))
                          return !current.includes(label)
                        }).map((label) => (
                          <button key={label} type="button"
                            onClick={() => {
                              const current = editLabelInput.split(",").map((i) => i.trim().toLowerCase()).filter(Boolean)
                              setEditLabelInput(Array.from(new Set([...current, label])).join(", "))
                            }}
                            className="rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-sm capitalize text-white transition hover:bg-white hover:text-black">
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {editLabelInput.split(",").map((l) => l.trim().toLowerCase()).filter(Boolean).map((label) => (
                        <span key={label} className="rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-sm capitalize text-white">{label}</span>
                      ))}
                    </div>
                    <input ref={replaceInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => replaceActivePhoto(e.target.files?.[0] ?? null)} />
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={savePhotoEdits} disabled={isSavingEdit} className="rounded-full bg-white px-4 py-2 text-sm text-black disabled:opacity-50">{isSavingEdit ? "Saving..." : "Save changes"}</button>
                      <button type="button" onClick={() => replaceInputRef.current?.click()} disabled={isReplacing} className="rounded-full border border-white/30 bg-white/5 px-4 py-2 text-sm text-white disabled:opacity-50">{isReplacing ? "Replacing..." : "Replace photo"}</button>
                      <button type="button" onClick={closeEditPanel} className="rounded-full border border-white/20 px-4 py-2 text-sm text-white">Cancel</button>
                      <button type="button" onClick={deleteActivePhoto} disabled={isDeletingPhoto} className="rounded-full border border-red-400/40 bg-red-500/10 px-4 py-2 text-sm text-red-200 disabled:opacity-50">{isDeletingPhoto ? "Deleting..." : "Delete photo"}</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <h2 className="text-sm font-medium text-white sm:text-base">{activePhoto.title}</h2>
                      {isAdminMode && (
                        <button type="button" onClick={(e) => { e.stopPropagation(); openEditPanel(activePhoto) }} className="rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-xs text-white transition hover:bg-white hover:text-black">Edit photo</button>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {parseLabels(activePhoto.labels).map((label) => (
                        <button key={label} type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            if (isCountryLabel(label)) { setSelectedCountry(label); setSelectedSubjects([]) }
                            else { setSelectedCountry(""); setSelectedSubjects([label]) }
                            closeEditPanel(); setActivePhoto(null)
                          }}
                          className="rounded-full border border-white/20 bg-white/5 px-2 py-0.5 text-[11px] capitalize text-white backdrop-blur-md transition hover:bg-white hover:text-black">
                          {label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {showContact && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4" onClick={() => setShowContact(false)}>
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-black p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-base font-medium text-white">Contact</h2>
              <button type="button" onClick={() => setShowContact(false)} className="text-sm text-white/50 hover:text-white/80">Close</button>
            </div>
            <div className="space-y-3">
              <input type="text" placeholder="Name (optional)" value={contactName} onChange={(e) => setContactName(e.target.value)} className="w-full rounded-xl border border-white/20 bg-black px-3 py-2 text-white outline-none" />
              <input type="email" placeholder="Email (optional)" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className="w-full rounded-xl border border-white/20 bg-black px-3 py-2 text-white outline-none" />
              <textarea placeholder="Your message" value={contactMessage} onChange={(e) => setContactMessage(e.target.value)} className="h-32 w-full rounded-xl border border-white/20 bg-black px-3 py-2 text-white outline-none" />
              <div className="flex items-center justify-between gap-3 pt-1">
                <button type="button" onClick={() => setShowContact(false)} className="text-sm text-white/50 hover:text-white/80">Cancel</button>
                <button type="button" onClick={submitContact} disabled={isSending} className="rounded-full bg-white px-5 py-2 text-black disabled:opacity-50">{isSending ? "Sending..." : "Send"}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showSubscribe && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/85 p-4" onClick={() => setShowSubscribe(false)}>
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-black p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-medium text-white">Monthly update</h2>
                <p className="mt-1 text-sm text-white/55">Once a month, a short email with the new photos I've added.</p>
              </div>
              <button type="button" onClick={() => setShowSubscribe(false)} className="text-sm text-white/50 hover:text-white/80">Close</button>
            </div>
            {subscribeStatus === "success" ? (
              <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-6 text-center text-sm text-white/80">
                You&apos;re subscribed
              </div>
            ) : (
              <div className="space-y-3">
                <input
                  type="email"
                  placeholder="your@email.com"
                  value={subscribeEmail}
                  onChange={(e) => { setSubscribeEmail(e.target.value); if (subscribeStatus === "error") setSubscribeStatus("idle") }}
                  onKeyDown={(e) => { if (e.key === "Enter") submitSubscribe() }}
                  className="w-full rounded-xl border border-white/20 bg-black px-3 py-2 text-white outline-none"
                />
                {subscribeStatus === "error" && (
                  <p className="text-sm text-red-300">Please enter a valid email and try again.</p>
                )}
                <div className="flex items-center justify-between gap-3 pt-1">
                  <button type="button" onClick={() => setShowSubscribe(false)} className="text-sm text-white/50 hover:text-white/80">Maybe later</button>
                  <button type="button" onClick={submitSubscribe} disabled={subscribeStatus === "loading"} className="rounded-full bg-white px-5 py-2 text-black disabled:opacity-50">
                    {subscribeStatus === "loading" ? "Subscribing..." : "Subscribe"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  )
}

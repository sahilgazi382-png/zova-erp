const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const PAGE_MARGIN_MM = 10;
const CAPTURE_WIDTH_PX = 794; // ~A4 width at 96dpi

/**
 * Sanitize a string for safe cross-platform PDF filenames.
 */
export function sanitizeFilename(name, fallback = "document") {
  const cleaned = String(name || "")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_.]+|[-_.]+$/g, "")
    .slice(0, 120)
    .replace(/[-_.]+$/g, "");
  return cleaned || fallback;
}

/**
 * Wait briefly for images inside a cloned element to settle so logos render reliably.
 */
function waitForImages(root, timeoutMs = 4000) {
  const images = Array.from(root.querySelectorAll("img"));
  if (images.length === 0) return Promise.resolve();

  return Promise.all(
    images.map(
      (img) =>
        new Promise((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          const timer = setTimeout(resolve, timeoutMs);
          const done = () => {
            clearTimeout(timer);
            resolve();
          };
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
        })
    )
  );
}

/**
 * Render an off-screen pure-white A4 clone of a printable DOM element and trigger
 * a multi-page-safe direct PDF download via html2canvas + jsPDF.
 */
export async function downloadElementAsPdf(element, filename = "document.pdf") {
  if (!element) {
    throw new Error("Printable document is not ready yet.");
  }

  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);

  const rawStem = String(filename || "document").replace(/\.pdf$/i, "");
  const finalName = `${sanitizeFilename(rawStem, "document")}.pdf`;

  const host = document.createElement("div");
  host.setAttribute("data-pdf-export-host", "true");
  host.setAttribute("data-theme", "light");
  Object.assign(host.style, {
    position: "fixed",
    left: "-99999px",
    top: "0",
    width: `${CAPTURE_WIDTH_PX}px`,
    padding: "24px",
    backgroundColor: "#ffffff",
    color: "#0f172a",
    colorScheme: "light",
    fontFamily: "Inter, system-ui, -apple-system, sans-serif",
    zIndex: "-1",
    boxSizing: "border-box",
    pointerEvents: "none",
  });

  const clone = element.cloneNode(true);
  clone.style.display = "block";
  clone.style.width = "100%";
  clone.style.margin = "0";
  clone.style.padding = "0";
  clone.style.backgroundColor = "#ffffff";
  clone.style.color = "#0f172a";

  // Hint CORS loading on external logo images so toDataURL never fails
  clone.querySelectorAll("img").forEach((img) => {
    if (!img.getAttribute("crossorigin")) {
      img.setAttribute("crossorigin", "anonymous");
    }
  });

  host.appendChild(clone);
  document.body.appendChild(host);

  try {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => {});
    }
    await waitForImages(host);

    const canvas = await html2canvas(host, {
      scale: 2,
      useCORS: true,
      allowTaint: false,
      backgroundColor: "#ffffff",
      width: CAPTURE_WIDTH_PX,
      windowWidth: CAPTURE_WIDTH_PX,
      logging: false,
      onclone: (clonedDoc) => {
        const clonedHost = clonedDoc.querySelector("[data-pdf-export-host='true']");
        if (clonedHost) {
          clonedHost.style.left = "0px";
          clonedHost.style.position = "relative";
        }
      },
    });

    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
      compress: true,
    });

    const contentWidthMm = A4_WIDTH_MM - PAGE_MARGIN_MM * 2;
    const contentHeightMm = A4_HEIGHT_MM - PAGE_MARGIN_MM * 2;
    const pageSliceHeightPx = Math.max(
      1,
      Math.floor((canvas.width * contentHeightMm) / contentWidthMm)
    );

    const totalPages = Math.max(1, Math.ceil(canvas.height / pageSliceHeightPx));

    for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
      const startY = pageIndex * pageSliceHeightPx;
      const sliceHeightPx = Math.min(pageSliceHeightPx, canvas.height - startY);
      if (sliceHeightPx <= 0) break;

      if (pageIndex > 0) {
        pdf.addPage();
      }

      const sliceCanvas = document.createElement("canvas");
      sliceCanvas.width = canvas.width;
      sliceCanvas.height = sliceHeightPx;
      const ctx = sliceCanvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
        ctx.drawImage(
          canvas,
          0,
          startY,
          canvas.width,
          sliceHeightPx,
          0,
          0,
          canvas.width,
          sliceHeightPx
        );
      }

      const sliceHeightMm = (sliceHeightPx * contentWidthMm) / canvas.width;
      const imgData = sliceCanvas.toDataURL("image/png");
      pdf.addImage(
        imgData,
        "PNG",
        PAGE_MARGIN_MM,
        PAGE_MARGIN_MM,
        contentWidthMm,
        sliceHeightMm,
        undefined,
        "FAST"
      );
    }

    pdf.save(finalName);
  } finally {
    host.remove();
  }
}

/**
 * Build a WhatsApp share link with optional phone number sanitization.
 */
export function buildWhatsAppShareUrl(phone, text) {
  const digits = String(phone || "").replace(/[^\d]/g, "");
  const encodedText = encodeURIComponent(String(text || ""));
  return digits
    ? `https://wa.me/${digits}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
}

/**
 * Build a mailto link with pre-filled subject and body.
 */
export function buildMailtoUrl(email, subject, body) {
  const to = String(email || "").trim();
  const params = new URLSearchParams();
  if (subject) params.set("subject", subject);
  if (body) params.set("body", body);
  // Use %20 instead of + for better compatibility across mail clients
  const qs = params.toString().replace(/\+/g, "%20");
  return `mailto:${to}${qs ? `?${qs}` : ""}`;
}

/**
 * Check if the browser supports the Web Share API.
 */
export function canUseNativeShare() {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

import type { MetadataRoute } from "next"

/** The app's name and icons for a home screen and for wallets that read them here. It opens as a normal page. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Avana",
    short_name: "Avana",
    description: "Borrow against LP positions, lend and swap on Avana.",
    start_url: "/",
    display: "browser",
    background_color: "#ffffff",
    theme_color: "#01aacf",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  }
}

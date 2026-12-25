import "@testing-library/jest-dom/vitest"
import { preloadPickerMenu } from "@/app/components/picker-menu"

// PickerMenu loads its Radix dropdown on first use in the app; tests drive the loaded menu straight away.
await preloadPickerMenu()

import { BrandIcon, BrandLogo } from "./brand-logo"

export function HeaderBrand() {
  return (
    <>
      <BrandIcon className="xl:hidden" />
      <BrandLogo className="hidden xl:inline-flex" visibleFrom="xl" />
    </>
  )
}

export function MobileHeaderBrand() {
  return <BrandIcon mono />
}

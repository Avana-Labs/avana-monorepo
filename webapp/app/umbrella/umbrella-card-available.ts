import { isSandboxPage } from "@/app/lib/network-mode/client"
import { umbrellaDeployments, type UmbrellaDeployment } from "@/app/lib/umbrella/deployment"

export function chainUmbrellaDeployments(): UmbrellaDeployment[] {
  try {
    return umbrellaDeployments(process.env.NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS ?? "[]")
  } catch {
    return []
  }
}

export function umbrellaCardAvailable(): boolean {
  return isSandboxPage() || chainUmbrellaDeployments().length > 0
}

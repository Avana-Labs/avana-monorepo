import { REWARD_TASK_DEEP_LINKS } from "./catalog"

export function getTaskDeepLink(taskId: string) {
  return REWARD_TASK_DEEP_LINKS[taskId]
}


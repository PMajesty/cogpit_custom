import type { ModelContextLimits } from "../../../../shared/contracts/orchestration"
import { createContext } from "react"

export const ProviderSelection = createContext<{ compactSessionId?: string; limits?: ModelContextLimits }>({})

// An action that failed, for the alert on the page (components/app/PageError.vue).
// It stays until you dismiss it, or until another action fails.
import { ref } from "vue"

export const pageError = ref<string | null>(null)
export const showError = (message: string) => { pageError.value = message }

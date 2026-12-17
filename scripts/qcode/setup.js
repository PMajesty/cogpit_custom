const $ = id => document.getElementById(id)
const key = $("key"), mode = $("mode"), proxy = $("proxy")
$("toggle").onclick = () => {
  const show = key.type === "password"
  key.type = show ? "text" : "password"
  $("toggle").textContent = show ? "Скрыть" : "Показать"
  $("toggle").setAttribute("aria-pressed",String(show))
}
window.setup.read().then(({saved,mode:choice,hasProxy,unreadable})=>{
  if (saved) {
    document.querySelector("h1").textContent = "Подключение qCode"
    $("info").textContent = "Чтобы изменить только подключение, оставьте поле ключа пустым."
    key.placeholder = "Ключ сохранён"
    key.required = false
    $("submit").textContent = "Проверить и сохранить"
  }
  mode.value = choice
  proxy.placeholder = hasProxy ? "Оставьте пустым для сохранённого прокси" : "proxy.example.org:8080"
  mode.onchange = () => {
    $("custom").hidden = mode.value !== "custom"
    proxy.required = !hasProxy && mode.value === "custom"
    $("note").hidden = mode.value !== "default"
    $("error").textContent = ""
  }
  mode.onchange()
  if (unreadable) $("error").textContent = "Не удалось прочитать сохранённый ключ. Введите его заново."
})
document.querySelector("form").onsubmit = async event => {
  event.preventDefault()
  const fields = document.querySelector("fieldset")
  const label = $("submit").textContent
  fields.disabled = true
  $("submit").textContent = "Проверяем подключение…"
  $("error").textContent = ""
  try {
    $("error").textContent = await window.setup.save({mode:mode.value,key:key.value,proxy:mode.value==="custom"?proxy.value:""}) || ""
  } catch { $("error").textContent = "Не удалось завершить проверку. Попробуйте ещё раз." }
  fields.disabled = false
  $("submit").textContent = label
}

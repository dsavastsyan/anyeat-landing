// Выгружает облегчённую структуру курса «Наука о фитнесе» («Тело по фактам») из course.json
// в telo-po-faktam/course-outline.json. В выгрузку попадают только структура и названия.
// Тексты уроков (script, notes, plan, lead, editorial, hint) не переносятся (из notes берётся только число минут освоения). Единственное исключение:
// пример карточки источника из research темы 19 (поле sourceExample).
//
// Запуск: node tools/build-course-outline.mjs <путь к course.json> [путь для результата]
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const TIER_IDS = ['osnovy', 'polny', 'maksimum']
const EXAMPLE_TOPIC = 19
const EXAMPLE_QUESTION = 'Что важнее: объём или сплит?'

/** Пример карточки источника: вопрос, тип работы со ссылкой, что нашли, граница вывода. */
export function buildSourceExample(course) {
  const topic = (course.topics || []).find((item) => item.n === EXAMPLE_TOPIC)
  const item = topic?.research?.find((entry) => entry.q === EXAMPLE_QUESTION)
  if (!topic || !item) return null
  const link = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/.exec(item.data)
  if (!link) return null
  const found = item.data.slice(0, item.data.indexOf('[')).trim()
  const work = link[1].charAt(0).toUpperCase() + link[1].slice(1)
  return {
    topic: `Тема ${topic.n}. ${topic.title}`,
    question: item.q,
    work,
    workUrl: link[2],
    found,
    limit: item.limit,
  }
}


// Время освоения урока, а не только видео: видео (верхняя граница длительности) + чтение конспекта
// в учебном темпе (100 слов в минуту, с терминами и формулами) + по минуте на открытие каждого источника.
// Сам текст конспекта в выгрузку не попадает, только итоговое число минут.
export function studyMinutes(lesson) {
  if (!String(lesson.notes || '').trim()) return 0   // урок ещё не написан: время не показываем
  const video = /(\d+)(?:\s*[–-]\s*(\d+))?\s*мин/.exec(String(lesson.duration || ''))
  const videoMin = video ? Number(video[2] || video[1]) : 0
  const notes = String(lesson.notes || '')
  const words = (notes.match(/[\p{L}\p{N}]+/gu) || []).length
  const links = (notes.match(/\]\(https?:\/\//g) || []).length
  return videoMin + Math.ceil(words / 100) + links
}

export function studyDuration(lesson) {
  const minutes = studyMinutes(lesson)
  return minutes ? `≈ ${minutes} мин: видео и конспект` : null
}

export function buildOutline(course) {
  const parts = (course.parts || []).map((part) => ({ n: part.n, title: part.title }))
  const tiers = (course.tiers || []).map((tier) => ({
    id: tier.id,
    title: tier.title,
    topics: tier.topics,
    price: tier.price,
  }))
  const topics = (course.topics || []).map((topic) => {
    if (!TIER_IDS.includes(topic.tier)) {
      throw new Error(`Тема ${topic.n}: неизвестный тариф «${topic.tier}»`)
    }
    return {
      n: topic.n,
      part: topic.part,
      tier: topic.tier,
      title: topic.title,
      workTitle: topic.workTitle || null,
      lessons: (topic.lessons || []).map((lesson) => ({
        id: lesson.id,
        title: lesson.title,
        duration: studyDuration(lesson),
        study: studyMinutes(lesson),
        objective: lesson.objective || null,
        free: lesson.free === true,
        ready: Boolean(String(lesson.notes || '').trim()),   // false: урок в плане, текста ещё нет
      })),
    }
  })
  return { name: course.name, brand: course.brand, parts, tiers, topics, sourceExample: buildSourceExample(course) }
}

async function main() {
  const [source, target] = process.argv.slice(2)
  if (!source) {
    console.error('Использование: node tools/build-course-outline.mjs <путь к course.json> [путь для результата]')
    process.exit(1)
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const out = resolve(target || resolve(root, 'telo-po-faktam/course-outline.json'))
  const outline = buildOutline(JSON.parse(await readFile(resolve(source), 'utf8')))
  await mkdir(dirname(out), { recursive: true })
  await writeFile(out, `${JSON.stringify(outline, null, 2)}\n`)
  const lessons = outline.topics.reduce((sum, topic) => sum + topic.lessons.length, 0)
  console.log(`Тем: ${outline.topics.length}, уроков: ${lessons}, пример источника: ${outline.sourceExample ? 'есть' : 'нет'} -> ${out}`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main()
}

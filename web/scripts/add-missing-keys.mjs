import fs from 'node:fs/promises'
import path from 'node:path'

const root = path.resolve('..')
const updates = [
  {
    file: path.join(root, 'web/classic/src/i18n/locales/zh-CN.json'),
    key: 'Before enabling content audit, configure a persistent CRYPTO_SECRET or SESSION_SECRET in the server environment (Docker environment variables or a Compose/Kubernetes Secret). Keep it stable across replicas and restarts; it is not stored on this page.',
    value:
      '启用内容审计前，请在服务器环境中配置持久的 CRYPTO_SECRET 或 SESSION_SECRET（Docker 环境变量，或 Compose/Kubernetes Secret）。请在副本和重启之间保持不变；它不会保存在此页面。',
  },
]

const channelRpmKeys = [
  'Channel RPM limit',
  '0 means unlimited. Counts upstream attempts across all nodes in a rolling 60-second window. Requires Redis.',
  'Channel RPM limit must be an integer between 0 and 100000.',
  'RPM limit reached',
]
const channelRpmTranslations = {
  en: channelRpmKeys,
  zh: ['渠道 RPM 限制', '0 表示不限。按滚动 60 秒窗口统计所有节点的上游请求次数，需要 Redis。', '渠道 RPM 限制必须为 0 到 100000 之间的整数。', 'RPM 已满'],
  'zh-TW': ['渠道 RPM 限制', '0 表示不限。以滾動 60 秒視窗統計所有節點的上游請求次數，需要 Redis。', '渠道 RPM 限制必須為 0 到 100000 之間的整數。', 'RPM 已滿'],
  fr: ['Limite RPM du canal', '0 signifie sans limite. Compte les tentatives en amont de tous les nœuds sur une fenêtre glissante de 60 secondes. Redis requis.', 'La limite RPM du canal doit être un entier entre 0 et 100000.', 'Limite RPM atteinte'],
  ja: ['チャネルの RPM 上限', '0 は無制限です。直近 60 秒間に全ノードから上流へ送信したリクエスト試行を集計します。Redis が必要です。', 'チャネルの RPM 上限は 0 から 100000 までの整数で指定してください。', 'RPM 上限に到達'],
  ru: ['Лимит RPM канала', '0 — без ограничений. Учитываются попытки запросов к провайдеру со всех узлов за скользящее окно 60 секунд. Требуется Redis.', 'Лимит RPM канала должен быть целым числом от 0 до 100000.', 'Лимит RPM достигнут'],
  vi: ['Giới hạn RPM của kênh', '0 là không giới hạn. Đếm các lần gửi yêu cầu đến nhà cung cấp từ mọi nút trong cửa sổ trượt 60 giây. Cần Redis.', 'Giới hạn RPM của kênh phải là số nguyên từ 0 đến 100000.', 'Đã đạt giới hạn RPM'],
}
for (const [locale, values] of Object.entries(channelRpmTranslations)) {
  const files = [
    path.join(root, 'web/src/i18n/locales', locale + '.json'),
    path.join(root, 'web/classic/src/i18n/locales', (locale === 'zh' ? 'zh-CN' : locale) + '.json'),
  ]
  for (const file of files) {
    updates.push(...channelRpmKeys.map((key, index) => ({ file, key, value: values[index] })))
  }
}

for (const update of updates) {
  const json = JSON.parse(await fs.readFile(update.file, 'utf8'))
  json.translation[update.key] = update.value
  await fs.writeFile(update.file, JSON.stringify(json, null, 2) + '\n', 'utf8')
  console.log(`Updated ${path.relative(root, update.file)}`)
}

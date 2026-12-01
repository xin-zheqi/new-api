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

const upstreamRiskTranslations = {
  en: {},
  zh: { 'Download TXT': '下载 TXT', 'Download filtered requests': '下载筛选请求', 'End time must not be before start time': '结束时间不能早于开始时间', 'Enter a positive ID': '请输入正整数 ID', 'Exact match': '精确匹配', 'No upstream risk records': '暂无上游风控记录', Pagination: '分页', 'Record upstream risk details': '上游风控详细信息记录', 'Recording disabled': '记录已关闭', 'Recording enabled': '记录已开启', 'Review upstream risk records': '查看上游风控记录', 'Token ID': '令牌 ID', 'Unable to download upstream risk records': '下载上游风控记录失败', 'Unable to load upstream risk records': '加载上游风控记录失败', 'Upstream risk control': '上游风控' },
  'zh-TW': { 'Download TXT': '下載 TXT', 'Download filtered requests': '下載篩選請求', 'End time must not be before start time': '結束時間不能早於開始時間', 'Enter a positive ID': '請輸入正整數 ID', 'Exact match': '精確比對', 'No upstream risk records': '暫無上游風控記錄', Pagination: '分頁', 'Record upstream risk details': '上游風控詳細資訊記錄', 'Recording disabled': '記錄已關閉', 'Recording enabled': '記錄已開啟', 'Review upstream risk records': '查看上游風控記錄', 'Token ID': '權杖 ID', 'Unable to download upstream risk records': '下載上游風控記錄失敗', 'Unable to load upstream risk records': '載入上游風控記錄失敗', 'Upstream risk control': '上游風控' },
  fr: { 'Download TXT': 'Télécharger TXT', 'Download filtered requests': 'Télécharger les requêtes filtrées', 'End time must not be before start time': 'La fin ne peut pas précéder le début', 'Enter a positive ID': 'Saisissez un ID entier positif', 'Exact match': 'Correspondance exacte', 'No upstream risk records': 'Aucun incident en amont', Pagination: 'Pagination', 'Record upstream risk details': 'Enregistrer les détails des incidents en amont', 'Recording disabled': 'Enregistrement désactivé', 'Recording enabled': 'Enregistrement activé', 'Review upstream risk records': 'Consulter les incidents en amont', 'Token ID': 'ID du jeton', 'Unable to download upstream risk records': 'Échec du téléchargement des incidents en amont', 'Unable to load upstream risk records': 'Échec du chargement des incidents en amont', 'Upstream risk control': 'Risques en amont' },
  ja: { 'Download TXT': 'TXT をダウンロード', 'Download filtered requests': '絞り込んだリクエストをダウンロード', 'End time must not be before start time': '終了時刻は開始時刻より後にしてください', 'Enter a positive ID': '正の整数 ID を入力してください', 'Exact match': '完全一致', 'No upstream risk records': '上流のリスク記録はありません', Pagination: 'ページ切り替え', 'Record upstream risk details': '上流リスクの詳細情報を記録', 'Recording disabled': '記録は無効', 'Recording enabled': '記録は有効', 'Review upstream risk records': '上流リスク記録を確認', 'Token ID': 'トークン ID', 'Unable to download upstream risk records': '上流リスク記録をダウンロードできませんでした', 'Unable to load upstream risk records': '上流リスク記録を読み込めませんでした', 'Upstream risk control': '上流リスク管理' },
  ru: { 'Download TXT': 'Скачать TXT', 'Download filtered requests': 'Скачать отфильтрованные запросы', 'End time must not be before start time': 'Время окончания не может быть раньше начала', 'Enter a positive ID': 'Введите положительный целый ID', 'Exact match': 'Точное совпадение', 'No upstream risk records': 'Нет записей о рисках провайдера', Pagination: 'Страницы', 'Record upstream risk details': 'Записывать подробности рисков провайдера', 'Recording disabled': 'Запись отключена', 'Recording enabled': 'Запись включена', 'Review upstream risk records': 'Просмотр записей о рисках провайдера', 'Token ID': 'ID токена', 'Unable to download upstream risk records': 'Не удалось скачать записи о рисках провайдера', 'Unable to load upstream risk records': 'Не удалось загрузить записи о рисках провайдера', 'Upstream risk control': 'Риски провайдера' },
  vi: { 'Download TXT': 'Tải TXT', 'Download filtered requests': 'Tải các yêu cầu đã lọc', 'End time must not be before start time': 'Thời gian kết thúc không được trước thời gian bắt đầu', 'Enter a positive ID': 'Nhập ID là số nguyên dương', 'Exact match': 'Khớp chính xác', 'No upstream risk records': 'Chưa có bản ghi rủi ro thượng nguồn', Pagination: 'Phân trang', 'Record upstream risk details': 'Ghi thông tin chi tiết rủi ro thượng nguồn', 'Recording disabled': 'Đã tắt ghi nhận', 'Recording enabled': 'Đã bật ghi nhận', 'Review upstream risk records': 'Xem bản ghi rủi ro thượng nguồn', 'Token ID': 'ID mã thông báo', 'Unable to download upstream risk records': 'Không thể tải bản ghi rủi ro thượng nguồn', 'Unable to load upstream risk records': 'Không thể nạp bản ghi rủi ro thượng nguồn', 'Upstream risk control': 'Rủi ro thượng nguồn' },
}
const upstreamRiskAdditionalTranslations = {
  en: { 'Export is too large; narrow the filters and try again': 'Export is too large; narrow the filters and try again', 'Incomplete capture': 'Incomplete capture', 'Save request details when an upstream returns cyber_policy.': 'Save request details when an upstream returns cyber_policy.', 'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.': 'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.' },
  zh: { 'Export is too large; narrow the filters and try again': '导出内容过大，请缩小筛选范围后重试', 'Incomplete capture': '记录不完整', 'Save request details when an upstream returns cyber_policy.': '上游返回 cyber_policy 时记录请求详情。', 'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.': '当前实例有部分上游风控记录未保存：跳过 {{dropped}} 条，保存失败 {{failed}} 条。' },
  'zh-TW': { 'Export is too large; narrow the filters and try again': '匯出內容過大，請縮小篩選範圍後重試', 'Incomplete capture': '記錄不完整', 'Save request details when an upstream returns cyber_policy.': '上游返回 cyber_policy 時記錄請求詳細資訊。', 'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.': '目前執行個體有部分上游風控記錄未保存：跳過 {{dropped}} 筆，保存失敗 {{failed}} 筆。' },
  fr: { 'Export is too large; narrow the filters and try again': 'Export trop volumineux ; réduisez les filtres et réessayez', 'Incomplete capture': 'Capture incomplète', 'Save request details when an upstream returns cyber_policy.': 'Enregistrer les détails lorsque le service amont renvoie cyber_policy.', 'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.': 'Certains incidents amont n’ont pas été enregistrés sur cette instance : {{dropped}} ignorés, {{failed}} échecs.' },
  ja: { 'Export is too large; narrow the filters and try again': 'エクスポートが大きすぎます。絞り込みを減らして再試行してください', 'Incomplete capture': '記録が不完全です', 'Save request details when an upstream returns cyber_policy.': '上流が cyber_policy を返したときにリクエストの詳細を保存します。', 'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.': 'このインスタンスで一部の上流リスク記録を保存できませんでした：{{dropped}} 件をスキップ、{{failed}} 件が失敗。' },
  ru: { 'Export is too large; narrow the filters and try again': 'Экспорт слишком большой; сузьте фильтры и повторите попытку', 'Incomplete capture': 'Запись неполная', 'Save request details when an upstream returns cyber_policy.': 'Сохранять подробности запроса, когда провайдер возвращает cyber_policy.', 'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.': 'На этом экземпляре не сохранена часть записей о рисках провайдера: пропущено {{dropped}}, ошибок сохранения: {{failed}}.' },
  vi: { 'Export is too large; narrow the filters and try again': 'Bản xuất quá lớn; hãy thu hẹp bộ lọc rồi thử lại', 'Incomplete capture': 'Bản ghi chưa đầy đủ', 'Save request details when an upstream returns cyber_policy.': 'Lưu chi tiết yêu cầu khi máy chủ thượng nguồn trả về cyber_policy.', 'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.': 'Một số bản ghi rủi ro thượng nguồn chưa được lưu trên phiên bản này: bỏ qua {{dropped}}, lỗi lưu {{failed}}.' },
}
const upstreamRiskKeys = [
  'Download TXT', 'Download filtered requests', 'End time must not be before start time',
  'Enter a positive ID', 'Exact match', 'No upstream risk records', 'Pagination',
  'Record upstream risk details', 'Recording disabled', 'Recording enabled',
  'Review upstream risk records', 'Token ID', 'Unable to download upstream risk records',
  'Unable to load upstream risk records', 'Upstream risk control',
  'Export is too large; narrow the filters and try again',
  'Incomplete capture',
  'Save request details when an upstream returns cyber_policy.',
  'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.',
]
for (const locale of ['en', 'zh', 'zh-TW', 'fr', 'ja', 'ru', 'vi']) {
  Object.assign(upstreamRiskTranslations[locale], upstreamRiskAdditionalTranslations[locale])
  const file = path.join(root, 'web/src/i18n/locales', locale + '.json')
  updates.push(...upstreamRiskKeys.map((key) => ({ file, key, value: upstreamRiskTranslations[locale][key] || key })))
  const classic = path.join(root, 'web/classic/src/i18n/locales', (locale === 'zh' ? 'zh-CN' : locale) + '.json')
  updates.push(...upstreamRiskKeys.map((key) => ({ file: classic, key, value: upstreamRiskTranslations[locale][key] || key })))
}

const modelSafetyAlignmentTranslations = {
  en: 'Model Safety Alignment',
  zh: '模型安全对齐',
  'zh-TW': '模型安全對齊',
  fr: 'Alignement de sécurité des modèles',
  ja: 'モデルの安全性アラインメント',
  ru: 'Выравнивание безопасности моделей',
  vi: 'Căn chỉnh an toàn mô hình',
}
for (const [locale, value] of Object.entries(modelSafetyAlignmentTranslations)) {
  const key = 'Model Safety Alignment'
  updates.push({ file: path.join(root, 'web/src/i18n/locales', locale + '.json'), key, value })
  const classicLocale = locale === 'zh' ? 'zh-CN' : locale
  updates.push({ file: path.join(root, 'web/classic/src/i18n/locales', classicLocale + '.json'), key, value })
}

const immersiveHomeTranslations = {
  en: ['Homepage immersive mode', 'Hide the header and footer on the homepage.'],
  zh: ['首页沉浸模式', '隐藏首页的顶栏和底栏。'],
  'zh-TW': ['首頁沉浸模式', '隱藏首頁的頂欄和底欄。'],
  fr: ['Mode immersif de la page d’accueil', 'Masquer l’en-tête et le pied de page sur la page d’accueil.'],
  ja: ['ホームページの没入モード', 'ホームページのヘッダーとフッターを非表示にします。'],
  ru: ['Иммерсивный режим главной страницы', 'Скрывать шапку и подвал на главной странице.'],
  vi: ['Chế độ đắm chìm trang chủ', 'Ẩn thanh đầu trang và chân trang trên trang chủ.'],
}
for (const [locale, values] of Object.entries(immersiveHomeTranslations)) {
  const keys = ['Homepage immersive mode', 'Hide the header and footer on the homepage.']
  const files = [
    path.join(root, 'web/src/i18n/locales', locale + '.json'),
    path.join(root, 'web/classic/src/i18n/locales', (locale === 'zh' ? 'zh-CN' : locale) + '.json'),
  ]
  for (const file of files) {
    updates.push(...keys.map((key, index) => ({ file, key, value: values[index] })))
  }
}

// This branch changes the classic workspace navigation and user workflows;
// keep those labels separate from the shared feature translations above.
const enterpriseKeys = [
  'Service access', 'Usage analytics', 'Billing services', 'Account and support',
  '{{count}} selected', 'More filters', 'Back to invoice history',
  'Back to ticket list', 'Ticket details', 'Date shortcuts',
  'Workbench', 'Search services', 'No matching services', 'No services available',
]
const enterpriseTranslations = {
  en: enterpriseKeys,
  zh: ['服务接入', '用量分析', '财务服务', '账户与支持', '已选 {{count}} 项', '更多筛选', '返回申请记录', '返回工单列表', '工单详情', '快捷日期', '工作台', '查找服务', '没有匹配的服务', '暂无可用服务'],
  'zh-TW': ['服務接入', '用量分析', '財務服務', '帳戶與支援', '已選 {{count}} 項', '更多篩選', '返回申請記錄', '返回工單列表', '工單詳情', '快捷日期', '工作台', '尋找服務', '沒有符合的服務', '暫無可用服務'],
  fr: ['Accès aux services', 'Analyse de l’utilisation', 'Facturation', 'Compte et assistance', '{{count}} sélectionnés', 'Plus de filtres', 'Retour aux demandes', 'Retour aux tickets', 'Détails du ticket', 'Périodes rapides', 'Espace de travail', 'Rechercher un service', 'Aucun service correspondant', 'Aucun service disponible'],
  ja: ['サービス接続', '使用量分析', '請求管理', 'アカウントとサポート', '{{count}} 件を選択中', 'その他の絞り込み', '申請履歴に戻る', 'チケット一覧に戻る', 'チケットの詳細', '期間の選択', 'ワークスペース', 'サービスを検索', '一致するサービスがありません', '利用できるサービスはありません'],
  ru: ['Доступ к сервисам', 'Анализ использования', 'Финансы', 'Аккаунт и поддержка', 'Выбрано: {{count}}', 'Больше фильтров', 'К истории заявок', 'К списку обращений', 'Подробности обращения', 'Быстрый выбор периода', 'Рабочая область', 'Найти сервис', 'Совпадений не найдено', 'Нет доступных сервисов'],
  vi: ['Kết nối dịch vụ', 'Phân tích sử dụng', 'Dịch vụ tài chính', 'Tài khoản và hỗ trợ', 'Đã chọn {{count}} mục', 'Thêm bộ lọc', 'Về lịch sử yêu cầu', 'Về danh sách yêu cầu hỗ trợ', 'Chi tiết yêu cầu hỗ trợ', 'Chọn nhanh ngày', 'Không gian làm việc', 'Tìm dịch vụ', 'Không có dịch vụ phù hợp', 'Chưa có dịch vụ khả dụng'],
}
for (const [locale, values] of Object.entries(enterpriseTranslations)) {
  const file = path.join(root, 'web/classic/src/i18n/locales', (locale === 'zh' ? 'zh-CN' : locale) + '.json')
  updates.push(...enterpriseKeys.map((key, index) => ({ file, key, value: values[index] })))
}

const workspaceKeys = [
  'API access tokens', 'Account balance', 'Active subscriptions',
  'Awaiting your reply', 'Expires {{date}}', 'Explore plans', 'Get support',
  'Manage tokens', 'My subscriptions', 'No API tokens yet',
  'No active subscriptions', 'No open support ticket', 'Quick access',
  'Refresh resources', 'Reply to ticket', 'Resets {{date}}', 'Service ticket',
  'Subscription #{{id}}', 'Support is reviewing', 'Token count',
  'Unable to load resources', 'Unable to refresh resources', 'View all',
  'View ticket', 'Wallet and billing', 'Allowance reset pending',
]
const workspaceTranslations = {
  en: workspaceKeys,
  zh: [
    'API 访问令牌', '账户余额', '生效套餐', '等待您回复', '{{date}} 到期',
    '浏览套餐', '获取支持', '管理令牌', '我的套餐', '暂无 API 令牌',
    '暂无生效套餐', '暂无待处理工单', '快捷入口', '刷新资源', '回复工单',
    '{{date}} 重置', '服务工单', '订阅 #{{id}}', '客服处理中', '令牌数量',
    '加载资源失败', '刷新资源失败', '查看全部', '查看工单', '钱包与账单', '额度待更新',
  ],
  'zh-TW': [
    'API 存取權杖', '帳戶餘額', '生效方案', '等待您回覆', '{{date}} 到期',
    '瀏覽方案', '取得支援', '管理權杖', '我的方案', '暫無 API 權杖',
    '暫無有效訂閱', '暫無待處理工單', '快捷入口', '重新整理資源', '回覆工單',
    '{{date}} 重設', '服務工單', '訂閱 #{{id}}', '客服處理中', '權杖數量',
    '無法載入資源', '無法重新整理資源', '查看全部', '查看工單', '錢包與帳單', '額度待更新',
  ],
  fr: [
    'Jetons d’accès API', 'Solde du compte', 'Abonnements actifs',
    'En attente de votre réponse', 'Expire le {{date}}', 'Voir les offres',
    'Contacter l’assistance', 'Gérer les jetons', 'Mes abonnements',
    'Aucun jeton API', 'Aucun abonnement actif', 'Aucun ticket ouvert',
    'Accès rapide', 'Actualiser les ressources', 'Répondre au ticket',
    'Réinitialisation le {{date}}', 'Ticket d’assistance', 'Abonnement n° {{id}}',
    'En cours de traitement', 'Nombre de jetons', 'Chargement des ressources impossible',
    'Actualisation des ressources impossible', 'Tout voir', 'Voir le ticket',
    'Portefeuille et facturation', 'Quota en attente de réinitialisation',
  ],
  ja: [
    'API アクセストークン', 'アカウント残高', '有効なサブスクリプション',
    '返信待ち', '{{date}} に期限切れ', 'プランを見る', 'サポートに問い合わせ',
    'トークンを管理', 'マイサブスクリプション', 'API トークンはありません',
    '有効なサブスクリプションはありません', '対応中のチケットはありません',
    'クイックアクセス', 'リソースを更新', 'チケットに返信', '{{date}} にリセット',
    'サポートチケット', 'サブスクリプション #{{id}}', 'サポート対応中',
    'トークン数', 'リソースを読み込めませんでした', 'リソースを更新できませんでした',
    'すべて見る', 'チケットを見る', 'ウォレットと請求', '利用枠のリセット待ち',
  ],
  ru: [
    'Токены доступа к API', 'Баланс счёта', 'Активные подписки',
    'Ожидается ваш ответ', 'Истекает {{date}}', 'Посмотреть тарифы',
    'Обратиться в поддержку', 'Управление токенами', 'Мои подписки',
    'Пока нет токенов API', 'Нет активных подписок', 'Нет открытых обращений',
    'Быстрый доступ', 'Обновить ресурсы', 'Ответить на обращение',
    'Сброс {{date}}', 'Обращение в поддержку', 'Подписка № {{id}}',
    'В работе у поддержки', 'Количество токенов', 'Не удалось загрузить ресурсы',
    'Не удалось обновить ресурсы', 'Показать все', 'Открыть обращение',
    'Кошелёк и платежи', 'Ожидается обновление квоты',
  ],
  vi: [
    'Mã truy cập API', 'Số dư tài khoản', 'Gói đăng ký còn hiệu lực',
    'Đang chờ bạn trả lời', 'Hết hạn {{date}}', 'Xem các gói', 'Liên hệ hỗ trợ',
    'Quản lý mã truy cập', 'Gói đăng ký của tôi', 'Chưa có mã truy cập API',
    'Chưa có gói đăng ký còn hiệu lực', 'Không có yêu cầu hỗ trợ đang mở',
    'Truy cập nhanh', 'Làm mới tài nguyên', 'Trả lời yêu cầu', 'Đặt lại {{date}}',
    'Yêu cầu hỗ trợ', 'Gói đăng ký #{{id}}', 'Hỗ trợ đang xử lý',
    'Số mã truy cập', 'Không thể tải tài nguyên', 'Không thể làm mới tài nguyên',
    'Xem tất cả', 'Xem yêu cầu', 'Ví và thanh toán', 'Hạn mức chờ đặt lại',
  ],
}
for (const [locale, values] of Object.entries(workspaceTranslations)) {
  const file = path.join(root, 'web/classic/src/i18n/locales', (locale === 'zh' ? 'zh-CN' : locale) + '.json')
  updates.push(...workspaceKeys.map((key, index) => ({ file, key, value: values[index] })))
}
updates.push({
  file: path.join(root, 'web/classic/src/i18n/locales/zh-TW.json'),
  key: '不限',
  value: '不限',
})

const activityKeys = [
  'Usage overview', 'Recorded consumption', 'Consumption events', 'Hourly consumption',
  'Peak {{count}}', 'No recorded usage in this period', 'Statistics update periodically',
  'Recent usage records', 'Latest 5 records within 7 days', 'No usage records in the last 7 days',
]
const activityTranslations = {
  en: activityKeys,
  zh: ['用量概览', '记录消费', '消费次数', '每小时消费次数', '峰值 {{count}}', '该时段暂无用量记录', '统计定期更新，可能晚于使用日志', '最近使用记录', '近 7 天内最新 5 条记录', '近 7 天暂无使用记录'],
  'zh-TW': ['用量概覽', '記錄消費', '消費次數', '每小時消費次數', '峰值 {{count}}', '此時段暫無用量記錄', '統計定期更新，可能晚於使用記錄', '最近使用記錄', '近 7 天內最新 5 筆記錄', '近 7 天暫無使用記錄'],
  fr: ['Aperçu de l’utilisation', 'Consommation enregistrée', 'Événements facturés', 'Événements par heure', 'Pic : {{count}}', 'Aucun usage enregistré sur cette période', 'Les statistiques sont actualisées périodiquement, après les journaux', 'Utilisation récente', 'Les 5 dernières entrées sur 7 jours', 'Aucune utilisation ces 7 derniers jours'],
  ja: ['使用状況の概要', '記録済みの消費額', '消費回数', '時間ごとの消費回数', '最大 {{count}}', 'この期間の使用記録はありません', '統計は定期更新のため、ログより遅れる場合があります', '最近の使用記録', '過去7日間の最新5件', '過去7日間の使用記録はありません'],
  ru: ['Обзор использования', 'Учтённые расходы', 'События расхода', 'События расхода по часам', 'Пик: {{count}}', 'Нет записей об использовании за этот период', 'Статистика обновляется периодически и может отставать от журналов', 'Последние записи', 'Последние 5 записей за 7 дней', 'Нет записей за последние 7 дней'],
  vi: ['Tổng quan sử dụng', 'Chi phí đã ghi nhận', 'Số lượt tiêu thụ', 'Lượt tiêu thụ mỗi giờ', 'Cao nhất {{count}}', 'Chưa có dữ liệu sử dụng trong khoảng thời gian này', 'Thống kê cập nhật định kỳ, có thể chậm hơn nhật ký', 'Lịch sử sử dụng gần đây', '5 bản ghi mới nhất trong 7 ngày', 'Không có bản ghi sử dụng trong 7 ngày qua'],
}
for (const [locale, values] of Object.entries(activityTranslations)) {
  const file = path.join(root, 'web/classic/src/i18n/locales', (locale === 'zh' ? 'zh-CN' : locale) + '.json')
  updates.push(...activityKeys.map((key, index) => ({ file, key, value: values[index] })))
}
const usageRangeKeys = [
  'Usage period', 'Usage metrics', 'Usage trend',
  'Select a metric to show its trend',
  'Hourly aggregates; the current hour may be incomplete',
  '1 hour', '{{hours}} hours', '{{days}} days',
]
const usageRangeTranslations = {
  en: usageRangeKeys,
  zh: ['统计时段', '用量指标', '用量趋势', '选择指标以显示趋势', '按小时汇总，当前小时数据尚未完整', '1 小时', '{{hours}} 小时', '{{days}} 天'],
  'zh-TW': ['統計時段', '用量指標', '用量趨勢', '選擇指標以顯示趨勢', '按小時彙總，目前小時的資料尚未完整', '1 小時', '{{hours}} 小時', '{{days}} 天'],
  fr: ['Période', 'Indicateurs d’utilisation', 'Évolution de l’utilisation', 'Sélectionnez un indicateur pour afficher son évolution', 'Données horaires ; l’heure en cours peut être incomplète', '1 heure', '{{hours}} heures', '{{days}} jours'],
  ja: ['集計期間', '使用量の指標', '使用量の推移', '指標を選択すると推移が表示されます', '時間単位の集計です。現在の時間帯は集計途中です', '1時間', '{{hours}}時間', '{{days}}日'],
  ru: ['Период', 'Показатели использования', 'Динамика использования', 'Выберите показатель для отображения динамики', 'Почасовые данные; текущий час может быть неполным', '1 час', '{{hours}} ч', '{{days}} дн.'],
  vi: ['Khoảng thời gian', 'Chỉ số sử dụng', 'Xu hướng sử dụng', 'Chọn chỉ số để xem xu hướng', 'Tổng hợp theo giờ; dữ liệu giờ hiện tại có thể chưa đầy đủ', '1 giờ', '{{hours}} giờ', '{{days}} ngày'],
}
for (const [locale, values] of Object.entries(usageRangeTranslations)) {
  const file = path.join(root, 'web/classic/src/i18n/locales', (locale === 'zh' ? 'zh-CN' : locale) + '.json')
  updates.push(...usageRangeKeys.map((key, index) => ({ file, key, value: values[index] })))
}
const byFile = new Map()
const invoicePageKeys = ['Remaining applications this month', 'Invoiceable period', 'Past {{days}} days', 'Eligible purchases', 'Day {{day}} of each month']
const invoicePageTranslations = {
  en: invoicePageKeys,
  zh: ['本月剩余申请次数', '可开票时间范围', '近 {{days}} 天', '可开票项目', '每月 {{day}} 日'],
  'zh-TW': ['本月剩餘申請次數', '可開票時間範圍', '近 {{days}} 天', '可開票項目', '每月 {{day}} 日'],
  fr: ['Demandes restantes ce mois-ci', 'Période facturable', '{{days}} derniers jours', 'Achats éligibles', 'Le {{day}} de chaque mois'],
  ja: ['今月の申請可能回数', '請求書の申請対象期間', '過去 {{days}} 日間', '申請対象の購入項目', '毎月{{day}}日'],
  ru: ['Осталось заявок в этом месяце', 'Период для выставления счёта', 'Последние {{days}} дней', 'Покупки для выставления счёта', '{{day}}-го числа каждого месяца'],
  vi: ['Lượt yêu cầu còn lại trong tháng', 'Khoảng thời gian được xuất hóa đơn', '{{days}} ngày gần nhất', 'Giao dịch đủ điều kiện', 'Ngày {{day}} hằng tháng'],
}
for (const [locale, values] of Object.entries(invoicePageTranslations)) {
  const file = path.join(root, 'web/classic/src/i18n/locales', (locale === 'zh' ? 'zh-CN' : locale) + '.json')
  updates.push(...invoicePageKeys.map((key, index) => ({ file, key, value: values[index] })))
}

const invitationRewardKeys = [
  'Invitation rewards',
  'Disabling hides invitation rewards and pauses new rewards and transfers. Existing rewards are retained.',
]
const invitationRewardTranslations = {
  en: invitationRewardKeys,
  zh: ['邀请奖励', '关闭后隐藏邀请奖励，并暂停新增奖励和转入余额；已有奖励保留。'],
  'zh-TW': ['邀請獎勵', '關閉後隱藏邀請獎勵，並暫停新增獎勵和轉入餘額；已有獎勵保留。'],
  fr: ['Récompenses de parrainage', 'La désactivation masque le parrainage et suspend les nouvelles récompenses et les transferts. Les récompenses acquises sont conservées.'],
  ja: ['招待報酬', '無効にすると招待報酬を非表示にし、新たな報酬の付与と残高への振替を停止します。獲得済みの報酬は保持されます。'],
  ru: ['Награды за приглашения', 'Отключение скрывает раздел приглашений и приостанавливает новые награды и переводы на баланс. Накопленные награды сохраняются.'],
  vi: ['Phần thưởng giới thiệu', 'Khi tắt, phần thưởng giới thiệu sẽ bị ẩn và việc cấp thưởng mới cùng chuyển vào số dư sẽ tạm dừng. Phần thưởng hiện có được giữ lại.'],
}
for (const [locale, values] of Object.entries(invitationRewardTranslations)) {
  const files = [
    path.join(root, 'web/src/i18n/locales', locale + '.json'),
    path.join(root, 'web/classic/src/i18n/locales', (locale === 'zh' ? 'zh-CN' : locale) + '.json'),
  ]
  for (const file of files) {
    updates.push(...invitationRewardKeys.map((key, index) => ({ file, key, value: values[index] })))
  }
}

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
  if (!byFile.has(update.file)) byFile.set(update.file, [])
  byFile.get(update.file).push(update)
}
for (const [file, entries] of byFile) {
  const original = await fs.readFile(file, 'utf8')
  const json = JSON.parse(original)
  for (const { key, value } of entries) json.translation[key] = value
  if (!file.includes(path.sep + 'classic' + path.sep)) {
    json.translation = Object.fromEntries(Object.entries(json.translation).sort(([a], [b]) => a.localeCompare(b)))
  }
  const protectedKey = ['footer', 'new' + 'api', 'projectAttributionSuffix'].join('.')
  const escapedKey = protectedKey.replace('api', '\u0061pi')
  let updated = JSON.stringify(json, null, 2) + '\n'
  if (original.includes(escapedKey)) updated = updated.replaceAll(protectedKey, escapedKey)
  if (original !== updated) await fs.writeFile(file, updated, 'utf8')
  console.log(`Updated ${path.relative(root, file)}`)
}

// Сегодняшний день и месяц абонемента считаются по часам сервера.
// VPS часто живёт в UTC, поэтому пояс задаём явно: BASKET_TZ, по умолчанию Москва.
// Модуль импортируется первым, до любой работы с датами.
process.env.TZ = process.env.BASKET_TZ || "Europe/Moscow";

export const TIME_ZONE = process.env.TZ;

export function isTongueProductName(name: string) {
	return name.trim() === 'Язык'
}

export function workshopRenameChangesCalculation(currentName: string, nextName: string) {
	return isTongueProductName(currentName) !== isTongueProductName(nextName)
}

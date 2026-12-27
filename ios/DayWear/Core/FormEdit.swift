import Foundation

struct FormEditConflict: LocalizedError {
    let fields: [String]
    var errorDescription: String? { "These details changed on another device while you were editing: \(fields.joined(separator: ", ")). Your draft is kept. Reload the latest details before changing the same fields." }
}

enum FormEdit {
    static func patch(initial: JSONRecord, edited: JSONRecord, current: JSONRecord) throws -> JSONRecord {
        func normalized(_ record: JSONRecord, _ field: String) -> JSONValue {
            if field == "wardrobeStatus" { return .string(record.string(field) == "wishlist" ? "wishlist" : "owned") }
            let value = record[field] ?? .string("")
            return value == .null ? .string("") : value
        }
        var patch: JSONRecord = [:]
        var conflicts: [String] = []
        for field in edited.keys.sorted() {
            let before = normalized(initial, field)
            let after = normalized(edited, field)
            if before == after { continue }
            let latest = normalized(current, field)
            if latest != before && latest != after { conflicts.append(field) }
            patch[field] = edited[field]
        }
        if !conflicts.isEmpty { throw FormEditConflict(fields: conflicts) }
        return patch
    }
}

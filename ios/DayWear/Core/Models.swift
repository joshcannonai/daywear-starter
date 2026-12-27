import Foundation

indirect enum JSONValue: Codable, Equatable, Sendable {
    case null, bool(Bool), number(Decimal), string(String), array([JSONValue]), object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null }
        else if let value = try? container.decode(Bool.self) { self = .bool(value) }
        else if let value = try? container.decode(Decimal.self) { self = .number(value) }
        else if let value = try? container.decode(String.self) { self = .string(value) }
        else if let value = try? container.decode([JSONValue].self) { self = .array(value) }
        else { self = .object(try container.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .string(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        }
    }

    var string: String? { if case .string(let value) = self { return value }; return nil }
    var object: [String: JSONValue]? { if case .object(let value) = self { return value }; return nil }
    var array: [JSONValue]? { if case .array(let value) = self { return value }; return nil }
    var bool: Bool? { if case .bool(let value) = self { return value }; return nil }
    var integer: Int? { if case .number(let value) = self { return NSDecimalNumber(decimal: value).intValue }; return nil }
    var stringValue: String? { string }
    var objectValue: JSONRecord? { object }
    var arrayValue: [JSONValue]? { array }
    var boolValue: Bool? { bool }
}

typealias JSONRecord = [String: JSONValue]

extension Dictionary where Key == String, Value == JSONValue {
    func string(_ key: String) -> String { self[key]?.string ?? "" }
    func text(_ key: String) -> String { string(key) }
    func array(_ key: String) -> [JSONValue] { self[key]?.array ?? [] }
    var recordID: String { string("id") }
    var recordName: String { string("name") }
    var category: String { string("category") }
    var itemIDs: [String] { array("itemIds").compactMap(\.string) }
    var imageAsset: String { string("image") }
}

struct WardrobeDocument: Codable, Equatable, Sendable {
    var garments: [JSONRecord]
    var looks: [JSONRecord]
    static let empty = WardrobeDocument(garments: [], looks: [])
}

struct MediaLinks: Codable, Equatable, Sendable {
    let full: String
    let thumbnail: String
}

struct CloudSnapshot: Codable, Equatable, Sendable {
    let revision: Int
    let document: WardrobeDocument?
    let media: [String: MediaLinks]
}

enum WardrobeError: LocalizedError {
    case invalid(String)
    var errorDescription: String? { if case .invalid(let message) = self { return message }; return nil }
}

enum WardrobeMutation {
    static func select(id: String, in document: WardrobeDocument, selected: [String]) -> [String] {
        guard let piece = document.garments.first(where: { $0.recordID == id }) else { return selected }
        if selected.contains(id) { return selected.filter { $0 != id } }
        let other = selected.filter { selectedID in
            document.garments.first(where: { $0.recordID == selectedID })?.category != piece.category
        }
        return other + [id]
    }

    static func replace(oldID: String, with newID: String, in document: WardrobeDocument, selected: [String]) throws -> [String] {
        guard let index = selected.firstIndex(of: oldID), oldID != newID,
              !selected.contains(newID),
              let old = document.garments.first(where: { $0.recordID == oldID }),
              let new = document.garments.first(where: { $0.recordID == newID }),
              old.category == new.category else { throw WardrobeError.invalid("Choose an unselected replacement in the same category.") }
        var result = selected; result[index] = newID; return result
    }

    @discardableResult
    static func saveFit(name: String, selected: [String], document: inout WardrobeDocument, id: String = UUID().uuidString, now: Date = Date()) throws -> String {
        let available = Set(document.garments.map(\.recordID))
        var seen = Set<String>()
        let ids = selected.filter { available.contains($0) && seen.insert($0).inserted }
        guard !ids.isEmpty else { throw WardrobeError.invalid("Choose at least one piece to save a fit.") }
        if let existing = document.looks.first(where: { $0.string("source") == "saved" && Set($0.itemIDs) == Set(ids) && $0.itemIDs.count == ids.count }) { return existing.recordID }
        guard !document.looks.contains(where: { $0.recordID == id }) else { throw WardrobeError.invalid("This fit identifier already exists.") }
        let trimmed = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        document.looks.append([
            "id": .string(id), "name": .string(trimmed.isEmpty ? "My fit" : trimmed),
            "itemIds": .array(ids.map(JSONValue.string)), "source": .string("saved"), "angle": .number(0),
            "createdAt": .string(ISO8601DateFormatter().string(from: now)),
            "pieces": .array(document.garments.filter { ids.contains($0.recordID) }.map(JSONValue.object))
        ])
        return id
    }

    static func patchFit(id: String, patch: JSONRecord, document: inout WardrobeDocument) throws {
        guard let index = document.looks.firstIndex(where: { $0.recordID == id }) else { throw WardrobeError.invalid("This fit is no longer available.") }
        var result = document.looks[index]
        for (key, value) in patch {
            switch key {
            case "name":
                guard let name = value.string, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw WardrobeError.invalid("Give the fit a name.") }
                result[key] = .string(String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80)))
            case "note":
                guard let note = value.string else { throw WardrobeError.invalid("The fit note must be text.") }
                result[key] = .string(String(note.prefix(1000)))
            case "favorite":
                guard value.bool != nil else { throw WardrobeError.invalid("The favorite value is invalid.") }
                result[key] = value
            default: throw WardrobeError.invalid("This fit field cannot be edited here.")
            }
        }
        document.looks[index] = result
    }

    static func removeFit(id: String, document: inout WardrobeDocument) { document.looks.removeAll { $0.recordID == id } }

    static func patchGarment(id: String, patch: JSONRecord, document: inout WardrobeDocument) throws {
        guard let index = document.garments.firstIndex(where: { $0.recordID == id }) else { throw WardrobeError.invalid("This piece is no longer available.") }
        var result = document.garments[index]
        for (key, value) in patch {
            guard ["size", "material", "wardrobeStatus", "purchasedAt"].contains(key) else { throw WardrobeError.invalid("This clothing field cannot be edited here.") }
            guard let text = value.string, text.count <= 2000 else { throw WardrobeError.invalid("A clothing detail is invalid.") }
            if key == "purchasedAt" && !PurchaseDate.isValid(text) { throw WardrobeError.invalid("Use a real purchase date or leave it empty.") }
            if key == "wardrobeStatus" && !["owned", "wishlist"].contains(text) { throw WardrobeError.invalid("Choose Closet or Wishlist.") }
            result[key] = .string(text)
        }
        document.garments[index] = result
    }

    static func loadFit(id: String, document: inout WardrobeDocument) throws -> [String] {
        guard let fit = document.looks.first(where: { $0.recordID == id }) else { throw WardrobeError.invalid("This fit is no longer available.") }
        if !fit.string("inspirationImage").isEmpty { throw WardrobeError.invalid("This inspiration preview has no editable clothing selection. Its saved images remain available.") }
        let snapshots = fit.array("pieces").compactMap(\.object)
        let existing = Set(document.garments.map(\.recordID))
        document.garments.append(contentsOf: snapshots.filter { !existing.contains($0.recordID) })
        let available = Set(document.garments.map(\.recordID))
        return fit.itemIDs.filter { available.contains($0) }
    }
}

enum PurchaseDate {
    private static var formatter: DateFormatter {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.isLenient = false
        return formatter
    }
    static func parse(_ value: String) -> Date? {
        guard value.range(of: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$", options: .regularExpression) != nil,
              let date = formatter.date(from: value), formatter.string(from: date) == value else { return nil }
        return date
    }
    static func format(_ date: Date) -> String { formatter.string(from: date) }
    static func isValid(_ value: String) -> Bool { value.isEmpty || parse(value) != nil }
}

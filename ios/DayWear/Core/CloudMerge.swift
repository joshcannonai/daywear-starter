import Foundation

struct MergeConflict: LocalizedError {
    let paths: [String]
    var errorDescription: String? { "Both devices changed the same details. Your edits are retained until you choose which version to keep." }
}

enum CloudMerge {
    static func merge(base: WardrobeDocument, local: WardrobeDocument, remote: WardrobeDocument, preference: String? = nil) throws -> WardrobeDocument {
        var conflicts: [String] = []
        func mergeValue(_ before: JSONValue?, _ left: JSONValue?, _ right: JSONValue?, path: String) -> JSONValue? {
            if left == right { return left }
            if before == left { return right }
            if before == right { return left }
            if let b = before?.object, let l = left?.object, let r = right?.object {
                var result: JSONRecord = [:]
                for key in Set(b.keys).union(l.keys).union(r.keys).sorted() {
                    result[key] = mergeValue(b[key], l[key], r[key], path: "\(path).\(key)")
                }
                return .object(result)
            }
            conflicts.append(path)
            return preference == "remote" ? right : left
        }
        func collection(_ name: String, _ before: [JSONRecord], _ left: [JSONRecord], _ right: [JSONRecord]) throws -> [JSONRecord] {
            for records in [before, left, right] {
                guard records.allSatisfy({ !$0.recordID.isEmpty }), Set(records.map(\.recordID)).count == records.count else { throw WardrobeError.invalid("Duplicate or missing cloud record IDs.") }
            }
            let maps = [before, left, right].map { Dictionary(uniqueKeysWithValues: $0.map { ($0.recordID, JSONValue.object($0)) }) }
            var seen = Set<String>()
            let ids = (before + left + right).map(\.recordID).filter { seen.insert($0).inserted }
            return ids.compactMap { id in mergeValue(maps[0][id], maps[1][id], maps[2][id], path: "\(name).\(id)")?.object }
        }
        let result = try WardrobeDocument(
            garments: collection("garments", base.garments, local.garments, remote.garments),
            looks: collection("looks", base.looks, local.looks, remote.looks)
        )
        if !conflicts.isEmpty && preference == nil { throw MergeConflict(paths: conflicts) }
        return result
    }
}

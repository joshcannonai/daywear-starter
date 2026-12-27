import XCTest
import ImageIO
import UniformTypeIdentifiers
import UIKit
@testable import DayWear

final class CoreTests: XCTestCase {
    private let asset = "asset:" + String(repeating: "a", count: 64)

    private func piece(_ id: String = "shirt", category: String = "Tops") -> JSONRecord {
        ["id": .string(id), "name": .string("Cotton shirt"), "category": .string(category), "subtype": .string("Tee"), "color": .string("White"), "material": .string("Cotton"), "source": .string("photo"), "image": .string(asset), "wardrobeStatus": .string("owned")]
    }

    func testUnknownFieldsAndExplicitNullRoundTrip() throws {
        let bytes = Data("""
        {"garments":[{"id":"a","future":{"nullable":null,"value":9007199254740993,"list":[true,4.125,"source"]},"rotation16Images":{"15":"asset:abc"}}],"looks":[{"id":"b","pieces":[{"anything":false}],"frames":[{"angle":0,"url":"asset:example","mimeType":"image/webp"}]}]}
        """.utf8)
        let document = try JSONDecoder().decode(WardrobeDocument.self, from: bytes)
        let redecoded = try JSONDecoder().decode(WardrobeDocument.self, from: JSONEncoder().encode(document))
        XCTAssertEqual(document, redecoded)
        XCTAssertEqual(document.garments[0]["future"]?.object?["nullable"], .null)
        XCTAssertEqual(document.garments[0]["future"]?.object?["value"], .number(Decimal(string: "9007199254740993")!))
    }

    func testIndependentEditsAndAddedRecordsMergeWithoutLosingFields() throws {
        var original = piece()
        original["future"] = .object(["unknown": .bool(true)])
        let base = WardrobeDocument(garments: [original], looks: [])
        var local = base, remote = base
        local.garments[0]["size"] = .string("M")
        remote.garments[0]["material"] = .string("Linen")
        remote.garments.append(piece("trousers", category: "Bottoms"))
        let merged = try CloudMerge.merge(base: base, local: local, remote: remote)
        XCTAssertEqual(merged.garments.count, 2)
        XCTAssertEqual(merged.garments[0].string("size"), "M")
        XCTAssertEqual(merged.garments[0].string("material"), "Linen")
        XCTAssertEqual(merged.garments[0]["future"], original["future"])
    }

    func testSameFieldConflictAndExplicitResolution() throws {
        let base = WardrobeDocument(garments: [piece()], looks: [])
        var local = base, remote = base
        local.garments[0]["size"] = .string("M")
        remote.garments[0]["size"] = .string("L")
        XCTAssertThrowsError(try CloudMerge.merge(base: base, local: local, remote: remote)) { error in
            XCTAssertEqual((error as? MergeConflict)?.paths, ["garments.shirt.size"])
        }
        XCTAssertEqual(try CloudMerge.merge(base: base, local: local, remote: remote, preference: "local").garments[0].string("size"), "M")
        XCTAssertEqual(try CloudMerge.merge(base: base, local: local, remote: remote, preference: "remote").garments[0].string("size"), "L")
    }

    func testDeletionPropagatesAndDeleteVersusEditConflicts() throws {
        let base = WardrobeDocument(garments: [piece()], looks: [])
        XCTAssertEqual(try CloudMerge.merge(base: base, local: .empty, remote: base), .empty)
        var remote = base
        remote.garments[0]["material"] = .string("Linen")
        XCTAssertThrowsError(try CloudMerge.merge(base: base, local: .empty, remote: remote))
        XCTAssertEqual(try CloudMerge.merge(base: base, local: .empty, remote: remote, preference: "local"), .empty)
    }

    func testDuplicateIDsAreRejectedRatherThanTrapping() {
        let invalid = WardrobeDocument(garments: [piece(), piece()], looks: [])
        XCTAssertThrowsError(try CloudMerge.merge(base: .empty, local: invalid, remote: .empty))
    }

    func testSelectionReplacesCategoryAndPreservesOtherCategories() {
        let document = WardrobeDocument(garments: [piece("tee"), piece("shirt"), piece("pants", category: "Bottoms")], looks: [])
        XCTAssertEqual(WardrobeMutation.select(id: "shirt", in: document, selected: ["tee", "pants"]), ["pants", "shirt"])
        XCTAssertEqual(WardrobeMutation.select(id: "shirt", in: document, selected: ["pants", "shirt"]), ["pants"])
    }

    func testSavedFitSnapshotsDuplicatesAndPatchPreservation() throws {
        var garment = piece()
        garment["unknown"] = .object(["retain": .bool(true)])
        var document = WardrobeDocument(garments: [garment], looks: [])
        let id = try WardrobeMutation.saveFit(name: "  Today  ", selected: ["shirt", "shirt", "missing"], document: &document, id: "fit")
        XCTAssertEqual(id, "fit")
        XCTAssertEqual(document.looks[0].recordName, "Today")
        XCTAssertEqual(document.looks[0].itemIDs, ["shirt"])
        XCTAssertEqual(document.looks[0].array("pieces").first?.object, garment)
        XCTAssertEqual(try WardrobeMutation.saveFit(name: "Duplicate", selected: ["shirt"], document: &document), "fit")
        XCTAssertEqual(document.looks.count, 1)
        document.looks[0]["frames"] = .array([.object(["url": .string(asset), "mimeType": .string("image/webp"), "angle": .number(0)])])
        let before = document.looks[0]["frames"]
        try WardrobeMutation.patchFit(id: "fit", patch: ["name": .string("Tomorrow"), "note": .string("With jacket"), "favorite": .bool(true)], document: &document)
        XCTAssertEqual(document.looks[0]["frames"], before)
        XCTAssertEqual(document.looks[0].string("note"), "With jacket")
        document.garments.removeAll()
        XCTAssertEqual(try WardrobeMutation.loadFit(id: "fit", document: &document), ["shirt"])
        XCTAssertEqual(document.garments[0]["unknown"], garment["unknown"])
        WardrobeMutation.removeFit(id: "fit", document: &document)
        XCTAssertTrue(document.looks.isEmpty)
        XCTAssertEqual(document.garments.count, 1)
    }

    func testGarmentPatchRetainsImagesAndRejectsUnsupportedFieldsAtomically() throws {
        var garment = piece()
        garment["rotation16Images"] = .object(["0": .string(asset), "15": .string(asset)])
        var document = WardrobeDocument(garments: [garment], looks: [])
        try WardrobeMutation.patchGarment(id: "shirt", patch: ["size": .string("S"), "wardrobeStatus": .string("wishlist")], document: &document)
        XCTAssertEqual(document.garments[0]["rotation16Images"], garment["rotation16Images"])
        let before = document
        XCTAssertThrowsError(try WardrobeMutation.patchGarment(id: "shirt", patch: ["size": .string("L"), "id": .string("other")], document: &document))
        XCTAssertEqual(document, before)
    }

    func testCanonicalValidationRejectsSignedURLsAndOriginalFrames() throws {
        var document = WardrobeDocument(garments: [piece()], looks: [])
        try CanonicalDocument.validate(document)
        document.garments[0]["angleImages"] = .object(["1": .string("https://private.test/image?sig=temporary")])
        XCTAssertThrowsError(try CanonicalDocument.validate(document))
        document.garments[0].removeValue(forKey: "angleImages")
        document.garments[0]["videoEvidence"] = .object(["originalImages": .object(["front": .string(asset)])])
        XCTAssertThrowsError(try CanonicalDocument.validate(document))
    }

    func testAccountCacheIsolatesAccountsAndRetainsPendingWork() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let cache = try AccountCache(root: root)
        let entry = WardrobeCache(document: WardrobeDocument(garments: [piece()], looks: []), base: .empty, revision: 7, selectedIDs: ["shirt"])
        try cache.save(entry, uid: "owner_one")
        XCTAssertEqual(try cache.load(uid: "owner_one"), entry)
        XCTAssertNil(try cache.load(uid: "owner_two"))
        XCTAssertTrue(try XCTUnwrap(cache.load(uid: "owner_one")).hasPendingChanges)
        XCTAssertThrowsError(try cache.load(uid: "../escape"))
    }

    func testPhotoPreparationBoundsNormalizesAndStripsMetadata() throws {
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 2400, height: 1200), format: UIGraphicsImageRendererFormat.default())
        let image = renderer.image { context in UIColor.white.setFill(); context.fill(CGRect(x: 0, y: 0, width: 2400, height: 1200)) }
        let input = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(input, UTType.jpeg.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, try XCTUnwrap(image.cgImage), [kCGImagePropertyOrientation: 6, kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 40.0, kCGImagePropertyGPSLongitude: 111.0], kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2026:11:03 12:00:00"]] as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        let photo = try PhotoPreparation.prepare(data: input as Data)
        XCTAssertEqual(photo.mimeType, "image/jpeg")
        XCTAssertEqual(photo.hash, CloudClient.hash(photo.data))
        let source = try XCTUnwrap(CGImageSourceCreateWithData(photo.data as CFData, nil))
        let properties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        let width = try XCTUnwrap(properties[kCGImagePropertyPixelWidth] as? Int)
        let height = try XCTUnwrap(properties[kCGImagePropertyPixelHeight] as? Int)
        XCTAssertEqual(max(width, height), 1600)
        XCTAssertLessThan(width, height)
        XCTAssertNil(properties[kCGImagePropertyGPSDictionary])
        let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any]
        XCTAssertNil(exif?[kCGImagePropertyExifDateTimeOriginal])
    }

    func testInvalidFitPatchIsAtomic() throws {
        var document = WardrobeDocument(garments: [piece()], looks: [])
        _ = try WardrobeMutation.saveFit(name: "Original", selected: ["shirt"], document: &document, id: "fit")
        let before = document
        XCTAssertThrowsError(try WardrobeMutation.patchFit(id: "fit", patch: ["name": .string("Changed"), "notAllowed": .string("value")], document: &document))
        XCTAssertEqual(document, before)
    }

    func testCorruptCacheGetsRecoveryCopyBeforeCloudCanReplaceIt() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let cache = try AccountCache(root: root)
        let corrupt = Data("broken pending data".utf8)
        let filename = CloudClient.hash(Data("owner".utf8)) + ".json"
        try corrupt.write(to: root.appendingPathComponent(filename))
        XCTAssertThrowsError(try cache.load(uid: "owner"))
        let recovery = try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil).first { $0.lastPathComponent.hasPrefix("recovery-") }
        XCTAssertEqual(try Data(contentsOf: XCTUnwrap(recovery)), corrupt)
    }

    func testExactSwapPreservesMultipleAccessoriesAndOrder() throws {
        let document = WardrobeDocument(garments: [piece("cap", category: "Accessories"), piece("watch", category: "Accessories"), piece("belt", category: "Accessories"), piece("tee")], looks: [])
        let selected = ["cap", "tee", "watch"]
        XCTAssertEqual(try WardrobeMutation.replace(oldID: "cap", with: "belt", in: document, selected: selected), ["belt", "tee", "watch"])
        XCTAssertThrowsError(try WardrobeMutation.replace(oldID: "cap", with: "watch", in: document, selected: selected))
        XCTAssertThrowsError(try WardrobeMutation.replace(oldID: "cap", with: "tee", in: document, selected: selected))
    }

    func testPurchaseDateValidatesCalendarAndPreservesOtherFieldsOnFailure() throws {
        XCTAssertTrue(PurchaseDate.isValid("2024-02-29"))
        XCTAssertTrue(PurchaseDate.isValid(""))
        XCTAssertFalse(PurchaseDate.isValid("2025-02-29"))
        XCTAssertFalse(PurchaseDate.isValid("some note"))
        var document = WardrobeDocument(garments: [piece()], looks: [])
        let before = document
        XCTAssertThrowsError(try WardrobeMutation.patchGarment(id: "shirt", patch: ["size": .string("L"), "purchasedAt": .string("2026-13-01")], document: &document))
        XCTAssertEqual(document, before)
        try WardrobeMutation.patchGarment(id: "shirt", patch: ["purchasedAt": .string("2026-11-03")], document: &document)
        XCTAssertEqual(document.garments[0].string("purchasedAt"), "2026-11-03")
    }

    func testFormEditKeepsRemoteRenameWhileSavingOnlyLocalNote() throws {
        let initial: JSONRecord = ["name": .string("Original"), "note": .string("Old note")]
        let current: JSONRecord = ["name": .string("Laptop name"), "note": .string("Old note")]
        let edited: JSONRecord = ["name": .string("Original"), "note": .string("Phone note")]
        let patch = try FormEdit.patch(initial: initial, edited: edited, current: current)
        XCTAssertEqual(patch, ["note": .string("Phone note")])
        XCTAssertEqual(try FormEdit.patch(initial: ["note": .null], edited: ["note": .string("")], current: ["note": .null]), [:])
        var merged = current; merged.merge(patch) { _, new in new }
        XCTAssertEqual(merged.string("name"), "Laptop name")
        XCTAssertEqual(merged.string("note"), "Phone note")
    }

    func testSameDirtyFormFieldChangedRemotelyIsDeniedAtomically() throws {
        let initial: JSONRecord = ["size": .string("M"), "material": .string("Cotton")]
        let current: JSONRecord = ["size": .string("L"), "material": .string("Cotton")]
        let edited: JSONRecord = ["size": .string("S"), "material": .string("Wool")]
        XCTAssertThrowsError(try FormEdit.patch(initial: initial, edited: edited, current: current)) { error in
            XCTAssertEqual((error as? FormEditConflict)?.fields, ["size"])
        }
        XCTAssertEqual(current.string("material"), "Cotton")
        XCTAssertEqual(try FormEdit.patch(initial: ["size": .string("M")], edited: ["size": .string("L")], current: ["size": .string("L")]), ["size": .string("L")])
    }

    func testCorruptPhotoIsRejected() { XCTAssertThrowsError(try PhotoPreparation.prepare(data: Data("not an image".utf8))) }
}

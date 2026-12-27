import XCTest
@testable import DayWear

private final class CloudProtocolStub: URLProtocol {
    static var respond: ((URLRequest) throws -> (Int, Data))?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        do {
            let (status, data) = try Self.respond?(request) ?? (503, Data())
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch { client?.urlProtocol(self, didFailWithError: error) }
    }
    override func stopLoading() {}
}

final class CloudClientTests: XCTestCase {
    override func tearDown() { CloudProtocolStub.respond = nil; super.tearDown() }
    private func client(token: String = "test-token") -> CloudClient {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [CloudProtocolStub.self]
        return CloudClient(baseURL: URL(string: "https://api.example.test")!, getToken: { token }, session: URLSession(configuration: config))
    }

    func testGetUsesFirebaseBearerAndDecodesNullableDocument() async throws {
        CloudProtocolStub.respond = { request in
            XCTAssertEqual(request.url?.path, "/v1/wardrobe")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer test-token")
            XCTAssertNil(request.value(forHTTPHeaderField: "Origin"))
            return (200, Data("{\"revision\":0,\"document\":null,\"media\":{}}".utf8))
        }
        let snapshot = try await client().get()
        XCTAssertEqual(snapshot.revision, 0)
        XCTAssertNil(snapshot.document)
    }

    func testStaleWriteThrows409WithoutSuccessReceipt() async throws {
        CloudProtocolStub.respond = { request in
            XCTAssertEqual(request.httpMethod, "PUT")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
            return (409, Data("{\"error\":\"stale\"}".utf8))
        }
        do { _ = try await client().push(expectedRevision: 8, document: .empty); XCTFail("A stale write must fail.") }
        catch let error as CloudAPIError { XCTAssertEqual(error.status, 409) }
    }

    func testMissingTokenDoesNotSendRequest() async throws {
        CloudProtocolStub.respond = { _ in XCTFail("Missing identity must not make a request."); return (200, Data()) }
        do { _ = try await client(token: "").get(); XCTFail("A missing token must fail.") }
        catch let error as CloudAPIError { XCTAssertEqual(error.status, 401) }
    }

    func testUploadVerifiesExactHashedReceipt() async throws {
        let bytes = Data("synthetic-image-bytes".utf8)
        let hash = CloudClient.hash(bytes)
        CloudProtocolStub.respond = { request in
            XCTAssertEqual(request.url?.path, "/v1/assets/\(hash)")
            XCTAssertEqual(request.httpMethod, "PUT")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "image/png")
            return (200, Data("{\"asset\":\"asset:\(hash)\"}".utf8))
        }
        let uploaded = try await client().upload(data: bytes, mimeType: "image/png")
        XCTAssertEqual(uploaded, "asset:\(hash)")
        CloudProtocolStub.respond = { _ in (200, Data("{\"asset\":\"asset:wrong\"}".utf8)) }
        do { _ = try await client().upload(data: bytes, mimeType: "image/png"); XCTFail("Wrong receipt must fail.") }
        catch { XCTAssertTrue(error is WardrobeError) }
    }

    func testInvalidUploadDoesNotSendRequest() async throws {
        CloudProtocolStub.respond = { _ in XCTFail("Invalid uploads must fail before a request."); return (200, Data()) }
        do { _ = try await client().upload(data: Data(), mimeType: "image/png"); XCTFail("Empty images must fail.") }
        catch { XCTAssertTrue(error is WardrobeError) }
        do { _ = try await client().upload(data: Data([1]), mimeType: "image/heic"); XCTFail("HEIC needs conversion first.") }
        catch { XCTAssertTrue(error is WardrobeError) }
    }
}

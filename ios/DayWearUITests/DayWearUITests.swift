import XCTest

final class DayWearUITests: XCTestCase {
    override func setUpWithError() throws { continueAfterFailure = false }

    func testDailyFitCanBeSavedAndEditedInSampleSession() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--daywear-sample"]
        app.launch()
        XCTAssertTrue(app.staticTexts["My Closet"].waitForExistence(timeout: 10))
        app.buttons["select-sample-tee"].tap()
        app.buttons["select-sample-shorts"].tap()
        app.buttons["yourFitTray"].tap()
        let name = app.textFields["fitName"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        name.tap(); name.typeText("Morning test fit")
        app.buttons["saveFit"].tap()
        XCTAssertTrue(app.alerts["Fit saved"].waitForExistence(timeout: 5))
        app.alerts["Fit saved"].buttons["Done"].tap()
        app.tabBars.buttons["Fits"].tap()
        XCTAssertTrue(app.staticTexts["Morning test fit"].waitForExistence(timeout: 5))
        app.staticTexts["Morning test fit"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Load into Your Fit"].waitForExistence(timeout: 5))
        app.swipeUp()
        let favorite = app.switches["Favorite"]
        XCTAssertTrue(favorite.isHittable)
        print("Favorite accessibility control: \(favorite.debugDescription)")
        favorite.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertEqual(favorite.value as? String, "1")
        let notes = app.textViews["fitNote"].exists ? app.textViews["fitNote"] : app.textFields["fitNote"]
        XCTAssertTrue(notes.exists)
        notes.tap(); notes.typeText("Ready for tomorrow")
        app.toolbars.buttons["Done"].tap()
        app.buttons["Save details"].tap()
        XCTAssertEqual(favorite.value as? String, "1")
        let attachment = XCTAttachment(screenshot: app.screenshot()); attachment.name = "Saved fit details"; attachment.lifetime = .keepAlways; add(attachment)
    }

    func testCollectionsAndDetailInDarkMode() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--daywear-sample", "--daywear-dark"]
        app.launch()
        XCTAssertTrue(app.buttons["select-sample-tee"].waitForExistence(timeout: 10))
        let dark = XCTAttachment(screenshot: app.screenshot()); dark.name = "Closet dark"; dark.lifetime = .keepAlways; add(dark)
        app.buttons["Details for Everyday tee"].tap()
        XCTAssertTrue(app.staticTexts["Piece details"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["1 available views. Missing angles stay empty."].exists)
        app.sliders["Garment angle"].adjust(toNormalizedSliderPosition: 0.6)
        XCTAssertTrue(app.staticTexts["View not available"].exists)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.tabBars.buttons["Wishlist"].tap()
        XCTAssertTrue(app.buttons["select-sample-shoe"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["select-sample-tee"].exists)
    }

    func testLightWorkspaceShowsReadableNamesAndSampleNotice() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--daywear-sample", "--daywear-light"]
        app.launch()
        XCTAssertTrue(app.staticTexts["Sample workspace"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Everyday tee"].exists)
        XCTAssertTrue(app.staticTexts["Easy shorts"].exists)
        let image = XCTAttachment(screenshot: app.screenshot()); image.name = "Closet light"; image.lifetime = .keepAlways; add(image)
        app.buttons["Account and settings"].tap()
        XCTAssertTrue(app.staticTexts["Sample session. Your real wardrobe is not connected."].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["Sync now"].isEnabled)
    }
}

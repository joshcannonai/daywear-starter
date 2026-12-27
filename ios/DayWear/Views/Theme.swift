import SwiftUI

enum DayWearTheme {
    static let photo = Color(red: 226/255, green: 229/255, blue: 234/255)
    static func page(_ scheme: ColorScheme) -> Color { scheme == .dark ? Color(red: 22/255, green: 24/255, blue: 28/255) : Color(red: 244/255, green: 245/255, blue: 247/255) }
    static func raised(_ scheme: ColorScheme) -> Color { scheme == .dark ? Color(red: 44/255, green: 49/255, blue: 58/255) : .white }
}

struct BrandMark: View {
    var body: some View {
        HStack(spacing: 8) {
            DayWearMark().stroke(.primary, style: StrokeStyle(lineWidth: 2.4, lineCap: .round, lineJoin: .round)).frame(width: 30, height: 30).accessibilityHidden(true)
            Text("daywear").font(.title2.weight(.semibold)).tracking(-0.7)
        }
    }
}

struct EmptyMessage: View {
    let title: String
    let message: String
    let symbol: String
    var body: some View {
        ContentUnavailableView(title, systemImage: symbol, description: Text(message))
    }
}

struct DayWearMark: Shape {
    func path(in rect: CGRect) -> Path {
        let scale = min(rect.width, rect.height) / 32
        var path = Path()
        path.move(to: CGPoint(x: 8, y: 6)); path.addLine(to: CGPoint(x: 14, y: 6))
        path.addCurve(to: CGPoint(x: 26, y: 16), control1: CGPoint(x: 22, y: 6), control2: CGPoint(x: 26, y: 10))
        path.addCurve(to: CGPoint(x: 14, y: 26), control1: CGPoint(x: 26, y: 22), control2: CGPoint(x: 22, y: 26))
        path.addLine(to: CGPoint(x: 8, y: 26)); path.closeSubpath()
        path.move(to: CGPoint(x: 8, y: 16)); path.addLine(to: CGPoint(x: 20, y: 16))
        path.move(to: CGPoint(x: 14, y: 11)); path.addLine(to: CGPoint(x: 14, y: 21))
        return path.applying(CGAffineTransform(scaleX: scale, y: scale))
    }
}
